import { createLogger } from "../utils/logger.js";
import { GENERATED_IMAGE_STATUS } from "../constants/generated-image-status.js";
import { extensionForMime } from "../services/gemini-image-gen.service.js";

/**
 * Selects quality-checked JPEGs, groups by pet_id, downloads all source images,
 * sends them in a single request to the Vertex Gemini image model per variation,
 * uploads results to Drive under `generated-images`, persists `generated_images` rows,
 * and tracks `pet_media_collection.image_generation_status`.
 */
export class ImageGenerationJob {
  #dbService;
  #driveService;
  #geminiImageGenService;
  #config;
  #logger;

  constructor({ dbService, driveService, geminiImageGenService, config }) {
    this.#dbService = dbService;
    this.#driveService = driveService;
    this.#geminiImageGenService = geminiImageGenService;
    this.#config = config;
    this.#logger = createLogger("ImageGenerationJob");
  }

  /**
   * @param {{
   *   ranking_threshold?: number,
   *   images_per_source?: number,
   *   max_source_assets?: number,
   *   pet_id?: string,
   * }} opts
   */
  async execute(opts = {}) {
    const ig = this.#config.imageGeneration;
    const rankingThreshold =
      opts.ranking_threshold != null && Number.isFinite(Number(opts.ranking_threshold))
        ? Number(opts.ranking_threshold)
        : ig.defaultRankingThreshold;
    const variationCount =
      opts.images_per_source != null && Number.isFinite(Number(opts.images_per_source))
        ? Math.min(Math.max(1, Number(opts.images_per_source)), 20)
        : Math.min(Math.max(1, ig.defaultImagesPerSource || 3), 20);
    const maxSourceAssets =
      opts.max_source_assets != null && Number.isFinite(Number(opts.max_source_assets))
        ? Math.min(Math.max(1, Number(opts.max_source_assets)), 500)
        : Math.min(Math.max(1, ig.defaultMaxSourceAssets || 20), 500);

    const petIdFilter = opts.pet_id ? String(opts.pet_id) : undefined;

    const assets = await this.#dbService.listAssetsForImageGeneration({
      rankingThreshold,
      petId: petIdFilter,
      limit: maxSourceAssets,
    });

    if (assets.length === 0) {
      return {
        summary: {
          ranking_threshold: rankingThreshold,
          variations_per_batch: variationCount,
          source_assets: 0,
          pets: 0,
          generated_files: 0,
          failed_variations: 0,
        },
        by_pet: [],
      };
    }

    const folderName = ig.generatedFolderName || "generated-images";
    const rootFolderId = this.#config.google.driveFolderId;
    const generatedFolder = await this.#driveService.ensureFolder(rootFolderId, folderName);
    const parentFolderId = generatedFolder.id;

    /** @type {Map<string, object[]>} */
    const byPet = new Map();
    for (const row of assets) {
      const key = row.pet_id ?? "__null_pet__";
      if (!byPet.has(key)) byPet.set(key, []);
      byPet.get(key).push(row);
    }

    const byPetOut = [];
    let generatedFiles = 0;
    let failedVariations = 0;

    for (const [petKey, rows] of byPet) {
      const petId = petKey === "__null_pet__" ? null : petKey;
      const petSummary = {
        pet_id: petId,
        source_count: rows.length,
        uploads: [],
      };

      let collectionId = null;
      if (petId) {
        const col = await this.#dbService.getCollectionForPetImageGeneration(petId);
        collectionId = col?.id ?? null;
      }
      if (!collectionId && rows[0]?.pet_media_collection_id) {
        collectionId = rows[0].pet_media_collection_id;
      }

      const sourceAssetsJson = rows.map((a) => ({
        drive_media_asset_id: a.id,
        file_id: a.file_id,
        file_name: a.file_name,
        ranking: a.ranking,
      }));

      const imageBuffers = [];
      let downloadFailed = false;
      for (const asset of rows) {
        try {
          const buffer = await this.#driveService.downloadFile(asset.file_id);
          imageBuffers.push({ buffer, mimeType: asset.mime_type || "image/jpeg", asset });
        } catch (err) {
          this.#logger.error(`Download failed asset id=${asset.id}`, { message: err.message });
          downloadFailed = true;
        }
      }

      if (imageBuffers.length === 0) {
        this.#logger.warn(`Pet ${petId}: all source downloads failed — skipping`);
        await this.#dbService.insertGeneratedImage({
          pet_id: petId,
          generated_file_name: `(all-downloads-failed)-pet-${petId}`,
          status: GENERATED_IMAGE_STATUS.FAILED,
          error_message: "All source image downloads failed",
          pet_media_collection_id: collectionId,
          source_assets_json: sourceAssetsJson,
        });
        failedVariations += variationCount;
        if (collectionId) {
          await this.#dbService.updateCollectionImageGenerationStatus(collectionId, "failed");
        }
        byPetOut.push(petSummary);
        continue;
      }

      if (collectionId) {
        await this.#dbService.updateCollectionImageGenerationStatus(collectionId, "queued");
      }

      let petFailed = false;
      for (let v = 1; v <= variationCount; v += 1) {
        try {
          const out = await this.#geminiImageGenService.generateFromMultipleImages(
            imageBuffers.map((ib) => ({ buffer: ib.buffer, mimeType: ib.mimeType })),
            { variationIndex: v, totalVariations: variationCount }
          );

          if (!out?.buffer?.length) {
            throw new Error("Model returned no image data");
          }

          const ext = extensionForMime(out.mimeType);
          const safePet = (petId || "unknown").replace(/[^\w-]+/g, "_");
          const fileName = `${safePet}_batch_v${v}_${Date.now()}${ext}`;

          const uploaded = await this.#driveService.uploadFileBuffer({
            parentFolderId,
            name: fileName,
            buffer: out.buffer,
            mimeType: out.mimeType,
          });

          const drivePath = `${folderName}/${fileName}`;
          const record = await this.#dbService.insertGeneratedImage({
            pet_id: petId,
            generated_drive_file_id: uploaded.id,
            generated_file_name: fileName,
            drive_path: drivePath,
            mime_type: out.mimeType,
            status: GENERATED_IMAGE_STATUS.COMPLETED,
            variation_index: v,
            pet_media_collection_id: collectionId,
            source_assets_json: sourceAssetsJson,
          });

          generatedFiles += 1;
          petSummary.uploads.push({
            variation_index: v,
            generated_images_id: record.id,
            drive_file_id: uploaded.id,
            drive_path: drivePath,
            source_count: imageBuffers.length,
          });
        } catch (err) {
          this.#logger.error(`Generation failed pet=${petId} v=${v}`, { message: err.message });
          await this.#dbService.insertGeneratedImage({
            pet_id: petId,
            generated_file_name: `(failed)-pet-${petId}-v${v}`,
            status: GENERATED_IMAGE_STATUS.FAILED,
            error_message: err.message || String(err),
            variation_index: v,
            pet_media_collection_id: collectionId,
            source_assets_json: sourceAssetsJson,
          });
          failedVariations += 1;
          petFailed = true;
        }
      }

      for (const asset of rows) {
        try {
          await this.#dbService.updateAssetImageGenerateStatus(asset.id, "completed");
        } catch (e) {
          this.#logger.error(`updateAssetImageGenerateStatus failed asset=${asset.id}`, { message: e.message });
        }
      }

      if (collectionId) {
        const finalStatus = petFailed ? "failed" : "completed";
        await this.#dbService.updateCollectionImageGenerationStatus(collectionId, finalStatus);
      }

      byPetOut.push(petSummary);
    }

    return {
      summary: {
        ranking_threshold: rankingThreshold,
        variations_per_batch: variationCount,
        max_source_assets: maxSourceAssets,
        source_assets: assets.length,
        pets: byPet.size,
        generated_files: generatedFiles,
        failed_variations: failedVariations,
        drive_folder: folderName,
      },
      by_pet: byPetOut,
    };
  }
}
