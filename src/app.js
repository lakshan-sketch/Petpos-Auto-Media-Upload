import { createLogger } from "./utils/logger.js";
import { saveFile, ensureDirectory } from "./utils/file.utils.js";

export class App {
  #driveService;
  #geminiService;
  #config;
  #logger;

  constructor({ driveService, geminiService, config }) {
    this.#driveService = driveService;
    this.#geminiService = geminiService;
    this.#config = config;
    this.#logger = createLogger("App");
  }

  async listDriveImages() {
    const folderId = this.#config.google.driveFolderId;
    this.#logger.info(`Fetching images from Drive folder: ${folderId}`);

    const images = await this.#driveService.listImageFiles(folderId);

    images.forEach((file, i) => {
      this.#logger.info(
        `  [${i + 1}] ${file.name} (${file.mimeType}, ${formatBytes(file.size)})`
      );
    });

    return images;
  }

  async downloadAllImages() {
    const images = await this.listDriveImages();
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

  async run() {
    this.#logger.info("Starting application...");
    const images = await this.listDriveImages();

    if (images.length === 0) {
      this.#logger.warn("No images found in the specified folder.");
      return;
    }

    await this.downloadAllImages();
    this.#logger.info("Application finished.");
  }
}

function formatBytes(bytes) {
  if (!bytes) return "unknown size";
  const num = Number(bytes);
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(1)} MB`;
}
