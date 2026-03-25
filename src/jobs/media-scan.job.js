import { createLogger } from "../utils/logger.js";
import { extractPetId } from "../utils/pet-id.extractor.js";

const MEDIA_TYPES = {
  image: (mime) => mime.startsWith("image/"),
  video: (mime) => mime.startsWith("video/"),
};

function classifyMime(mimeType) {
  if (!mimeType) return "other";
  if (MEDIA_TYPES.image(mimeType)) return "image";
  if (MEDIA_TYPES.video(mimeType)) return "video";
  return "other";
}

export class MediaScanJob {
  #driveService;
  #dbService;
  #config;
  #logger;

  constructor({ driveService, dbService, config }) {
    this.#driveService = driveService;
    this.#dbService = dbService;
    this.#config = config;
    this.#logger = createLogger("MediaScanJob");
  }
   
  /**
   * Scans every subfolder inside /incoming on Google Drive.
   * For each media file (image or video) found, upserts a record in drive_media_assets.
   * Returns a summary object.
   */
  async execute() {
    const rootFolderId = this.#config.google.driveFolderId;
    const petIdPattern = this.#config.petIdPattern;

    this.#logger.info("MediaScanJob started");
    this.#logger.info(`Root Drive folder: ${rootFolderId}`);

    // 1. Resolve /incoming folder
    const incomingFolder = await this.#driveService.ensureFolder(
      rootFolderId,
      "incoming"
    );
    this.#logger.info(
      `Resolved /incoming folder: id=${incomingFolder.id}`
    );

    // 2. List all subfolders inside /incoming
    const subfolders = await this.#driveService.listSubfolders(
      incomingFolder.id
    );
    this.#logger.info(
      `Found ${subfolders.length} subfolder(s) inside /incoming`
    );

    if (subfolders.length === 0) {
      this.#logger.info("No subfolders to scan — exiting.");
      return {
        foldersScanned: 0,
        totalFiles: 0,
        images: 0,
        videos: 0,
        others: 0,
        upserted: 0,
      };
    }

    const summary = {
      foldersScanned: 0,
      totalFiles: 0,
      images: 0,
      videos: 0,
      others: 0,
      upserted: 0,
    };

    // 3. Process each subfolder
    for (const folder of subfolders) {
      this.#logger.info(
        `Scanning subfolder: "${folder.name}" (id: ${folder.id})`
      );

      const petId = extractPetId(folder.name, petIdPattern);
      const files = await this.#driveService.listFiles(folder.id);

      const mediaFiles = files.filter((f) => {
        const t = classifyMime(f.mimeType);
        return t === "image" || t === "video";
      });

      this.#logger.info(
        `  "${folder.name}": ${files.length} total files, ${mediaFiles.length} media files`
      );

      summary.foldersScanned += 1;

      for (const file of mediaFiles) {
        const mediaType = classifyMime(file.mimeType);
        const drivePath = `/incoming/${folder.name}/${file.name}`;

        const record = {
          folder_name: folder.name,
          folder_id: folder.id,
          pet_id: petId,
          file_id: file.id,
          file_name: file.name,
          media_type: mediaType,
          mime_type: file.mimeType ?? null,
          drive_path: drivePath,
          file_size: file.size ? Number(file.size) : null,
        };

        try {
          await this.#dbService.upsertMediaAsset(record);
          summary.upserted += 1;
          this.#logger.debug(
            `    Upserted: ${file.name} [${mediaType}]`
          );
        } catch (err) {
          this.#logger.error(
            `    Failed to upsert ${file.name}: ${err.message}`
          );
        }

        summary.totalFiles += 1;
        if (mediaType === "image") summary.images += 1;
        else if (mediaType === "video") summary.videos += 1;
        else summary.others += 1;
      }
    }

    this.#logger.info("MediaScanJob complete", summary);
    return summary;
  }
}
