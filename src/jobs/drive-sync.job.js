import { createLogger } from "../utils/logger.js";
import { saveFile, ensureDirectory } from "../utils/file.utils.js";
import { extractPetIdsFromFolders } from "../utils/pet-id.extractor.js";

export class DriveSyncJob {
  #driveService;
  #config;
  #logger;
  #running;

  constructor({ driveService, config }) {
    this.#driveService = driveService;
    this.#config = config;
    this.#logger = createLogger("DriveSyncJob");
    this.#running = false;
  }

  get isRunning() {
    return this.#running;
  }

  async syncFolderFiles() {
    const folderId = this.#config.google.driveFolderId;
    this.#logger.info(`Syncing all files from folder: ${folderId}`);

    const files = await this.#driveService.listFiles(folderId);
    this.#logger.info(`Found ${files.length} files.`);
    return { folderId, count: files.length, files };
  }

  async syncFolderTree() {
    const folderId = this.#config.google.driveFolderId;
    this.#logger.info(`Building folder tree from: ${folderId}`);

    const tree = await this.#driveService.listFolderTree(folderId);
    this.#logger.info(
      `Folder tree complete: ${tree.fileCount} files, ${tree.subfolderCount} subfolders at root.`
    );

    return { folderId, ...tree };
  }

  async syncSubfolders() {
    const folderId = this.#config.google.driveFolderId;
    this.#logger.info(`Listing subfolders in: ${folderId}`);

    const subfolders = await this.#driveService.listSubfolders(folderId);
    this.#logger.info(`Found ${subfolders.length} subfolders.`);

    return { folderId, count: subfolders.length, subfolders };
  }

  async extractPetIds(patternOverride) {
    const folderId = this.#config.google.driveFolderId;
    const pattern = patternOverride || this.#config.petIdPattern;

    this.#logger.info(`Extracting pet IDs from subfolders of: ${folderId}`);
    this.#logger.info(`Using pattern: /${pattern}/`);

    const subfolders = await this.#driveService.listSubfolders(folderId);
    this.#logger.info(`Found ${subfolders.length} subfolders to process.`);

    const result = extractPetIdsFromFolders(subfolders, pattern);

    this.#logger.info(`Extracted ${result.petIds.length} pet IDs: [${result.petIds.join(", ")}]`);

    return {
      folderId,
      pattern,
      totalFolders: subfolders.length,
      ...result,
    };
  }

  async syncImageFiles() {
    const folderId = this.#config.google.driveFolderId;
    this.#logger.info(`Syncing image files from folder: ${folderId}`);

    const images = await this.#driveService.listImageFiles(folderId);

    images.forEach((file, i) => {
      this.#logger.info(
        `  [${i + 1}] ${file.name} (${file.mimeType}, ${formatBytes(file.size)})`
      );
    });

    return { folderId, count: images.length, files: images };
  }

  async downloadImages() {
    const { files: images } = await this.syncImageFiles();
    const downloadDir = this.#config.paths.downloadDir;

    await ensureDirectory(downloadDir);
    this.#logger.info(`Downloading ${images.length} images to ${downloadDir}`);

    const results = [];

    for (const file of images) {
      try {
        const buffer = await this.#driveService.downloadFile(file.id);
        const savedPath = await saveFile(downloadDir, file.name, buffer);
        results.push({ file: file.name, status: "success", path: savedPath });
      } catch (err) {
        this.#logger.error(`Failed to download ${file.name}`, { error: err.message });
        results.push({ file: file.name, status: "error", error: err.message });
      }
    }

    const succeeded = results.filter((r) => r.status === "success").length;
    this.#logger.info(`Download complete: ${succeeded}/${images.length} succeeded.`);
    return results;
  }

  async execute() {
    if (this.#running) {
      this.#logger.warn("Sync already in progress, skipping.");
      return null;
    }

    this.#running = true;
    const startTime = Date.now();

    try {
      this.#logger.info("Drive sync job started.");
      const result = await this.syncFolderFiles();
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
      this.#logger.info(`Drive sync job completed in ${elapsed}s.`);
      return result;
    } catch (err) {
      this.#logger.error("Drive sync job failed.", { error: err.message });
      throw err;
    } finally {
      this.#running = false;
    }
  }
}

function formatBytes(bytes) {
  if (!bytes) return "unknown size";
  const num = Number(bytes);
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(1)} MB`;
}
