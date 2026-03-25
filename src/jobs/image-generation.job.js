import { createLogger } from "../utils/logger.js";
import { GENERATED_IMAGE_STATUS } from "../constants/generated-image-status.js";
import { extensionForMime } from "../services/gemini-image-gen.service.js";

/**
 * Selects quality-checked JPEGs, groups by pet_id, calls Vertex Gemini image model,
 * uploads to Drive under `generated-images`, persists `generated_images` rows.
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
    console.log("*****************opts******************", opts); 
    const ig = this.#config.imageGeneration;
    const rankingThreshold =
      opts.ranking_threshold != null && Number.isFinite(Number(opts.ranking_threshold))
        ? Number(opts.ranking_threshold)
        : ig.defaultRankingThreshold;
    const imagesPerSource =
      opts.images_per_source != null && Number.isFinite(Number(opts.images_per_source))
        ? Math.min(Math.max(1, Number(opts.images_per_source)), 20)
        : Math.min(Math.max(1, ig.defaultImagesPerSource || 3), 20);
    const maxSourceAssets =
      opts.max_source_assets != null && Number.isFinite(Number(opts.max_source_assets))
        ? Math.min(Math.max(1, Number(opts.max_source_assets)), 500)
        : Math.min(Math.max(1, ig.defaultMaxSourceAssets || 20), 500);

    const petIdFilter = opts.pet_id ? String(opts.pet_id) : undefined;
    console.log("*****************petIdFilter******************", petIdFilter);
    const assets = await this.#dbService.listAssetsForImageGeneration({
      rankingThreshold,
      petId: petIdFilter,
      limit: maxSourceAssets,
    });
    console.log("*****************assets******************", assets);
    if (assets.length === 0) {
      return {
        summary: {
          ranking_threshold: rankingThreshold,
          images_per_source: imagesPerSource,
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
      const petSummary = {
        pet_id: petKey === "__null_pet__" ? null : petKey,
        source_count: rows.length,
        uploads: [],
      };

      for (const asset of rows) {
        let buffer;
        try {
          buffer = await this.#driveService.downloadFile(asset.file_id);
        } catch (err) {
          this.#logger.error(`Download failed asset id=${asset.id}`, { message: err.message });
          for (let v = 1; v <= imagesPerSource; v += 1) {
            await this.#dbService.insertGeneratedImage({
              pet_id: asset.pet_id,
              source_drive_media_asset_id: asset.id,
              source_file_id: asset.file_id,
              generated_file_name: `(download-failed)-${asset.file_name}-v${v}`,
              status: GENERATED_IMAGE_STATUS.FAILED,
              error_message: `download: ${err.message}`,
              variation_index: v,
            });
            failedVariations += 1;
          }
          continue;
        }

        const mime = asset.mime_type || "image/jpeg";

        for (let v = 1; v <= imagesPerSource; v += 1) {
          try {
            const out = await this.#geminiImageGenService.generateVariation(buffer, mime, {
              variationIndex: v,
              totalVariations: imagesPerSource,
            });
            if (!out?.buffer?.length) {
              throw new Error("Model returned no image data");
            }

            const ext = extensionForMime(out.mimeType);
            const safePet = (asset.pet_id || "unknown").replace(/[^\w-]+/g, "_");
            const fileName = `${safePet}_src${asset.id}_v${v}_${Date.now()}${ext}`;

            const uploaded = await this.#driveService.uploadFileBuffer({
              parentFolderId,
              name: fileName,
              buffer: out.buffer,
              mimeType: out.mimeType,
            });

            const drivePath = `${folderName}/${fileName}`;
            const record = await this.#dbService.insertGeneratedImage({
              pet_id: asset.pet_id,
              source_drive_media_asset_id: asset.id,
              source_file_id: asset.file_id,
              generated_drive_file_id: uploaded.id,
              generated_file_name: fileName,
              drive_path: drivePath,
              mime_type: out.mimeType,
              status: GENERATED_IMAGE_STATUS.COMPLETED,
              variation_index: v,
            });

            generatedFiles += 1;
            petSummary.uploads.push({
              source_drive_media_asset_id: asset.id,
              variation_index: v,
              generated_images_id: record.id,
              drive_file_id: uploaded.id,
              drive_path: drivePath,
            });
          } catch (err) {
            this.#logger.error(`Generation failed asset id=${asset.id} v=${v}`, {
              message: err.message,
            });
            await this.#dbService.insertGeneratedImage({
              pet_id: asset.pet_id,
              source_drive_media_asset_id: asset.id,
              source_file_id: asset.file_id,
              generated_file_name: `(failed)-${asset.file_name}-v${v}`,
              status: GENERATED_IMAGE_STATUS.FAILED,
              error_message: err.message || String(err),
              variation_index: v,
            });
            failedVariations += 1;
          }
        }
      }

      byPetOut.push(petSummary);
    }

    return {
      summary: {
        ranking_threshold: rankingThreshold,
        images_per_source: imagesPerSource,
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
