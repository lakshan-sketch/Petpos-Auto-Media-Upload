import { mkdir, access, writeFile } from "fs/promises";
import { join } from "path";
import { createLogger } from "./logger.js";

const logger = createLogger("FileUtils");

const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".gif", ".bmp", ".webp", ".tiff", ".svg"]);

export function isImageFile(fileName) {
  const ext = fileName.slice(fileName.lastIndexOf(".")).toLowerCase();
  return IMAGE_EXTENSIONS.has(ext);
}

export async function ensureDirectory(dirPath) {
  try {
    await access(dirPath);
  } catch {
    await mkdir(dirPath, { recursive: true });
    logger.info(`Created directory: ${dirPath}`);
  }
}

export async function saveFile(dirPath, fileName, content) {
  await ensureDirectory(dirPath);
  const filePath = join(dirPath, fileName);
  await writeFile(filePath, content);
  logger.info(`Saved file: ${filePath}`);
  return filePath;
}
