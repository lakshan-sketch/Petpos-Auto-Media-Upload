import { mkdir, writeFile, readFile, rm } from "fs/promises";
import { join } from "path";
import { randomBytes } from "crypto";
import { createLogger } from "../utils/logger.js";
import { VIDEO_STATUSES } from "../queues/media-status.constants.js";
import { GENERATED_VIDEO_STATUS } from "../constants/generated-video-status.js";
import { muteVideoToFile } from "../services/video-mute.service.js";

/**
 * Drains video_process_queue: claim pending → queued, download, FFmpeg mute,
 * upload to Drive under a dedicated folder, upsert new drive_media_assets row,
 * mark original asset preprocessing-completed, queue row completed.
 */
export class VideoQueueProcessJob {
  #dbService;
  #driveService;
  #config;
  #logger;

  constructor({ dbService, driveService, config }) {
    this.#dbService = dbService;
    this.#driveService = driveService;
    this.#config = config;
    this.#logger = createLogger("VideoQueueProcessJob");
  }

  /**
   * @param {{ limit?: number }} opts
   */
  async execute(opts = {}) {
    const limit = Math.min(Math.max(1, opts.limit ?? 1), 50);
    const results = [];
    let processed = 0;

    const rootFolderId = this.#config.google.driveFolderId;
    const preprocessedName = this.#config.video.preprocessedFolderName;
    const ffmpegBin = this.#config.video.ffmpegPath;
    const baseDownloadDir = this.#config.paths.downloadDir;

    for (let i = 0; i < limit; i += 1) {
      const queueRow = await this.#dbService.claimNextVideoQueueRow();
      if (!queueRow) {
        this.#logger.info(`No pending video queue rows (processed ${processed})`);
        break;
      }

      const entry = {
        queueId: queueRow.id,
        driveMediaAssetId: queueRow.drive_media_asset_id,
        file_id: queueRow.file_id,
        file_name: queueRow.file_name,
        outcome: null,
        error: null,
        newFileId: null,
        newAssetId: null,
      };

      const workId = `${queueRow.id}-${randomBytes(4).toString("hex")}`;
      const workDir = join(baseDownloadDir, "video-work", workId);
      let safeInputName = String(queueRow.file_name || "video").replace(/[/\\]/g, "_");
      const inputPath = join(workDir, safeInputName);

      try {
        await mkdir(workDir, { recursive: true });

        const buffer = await this.#driveService.downloadFile(queueRow.file_id);
        await writeFile(inputPath, buffer);

        const { outputPath, outputFileName, mimeType } = await muteVideoToFile({
          inputPath,
          workDir,
          sourceFileName: queueRow.file_name,
          ffmpegBin,
        });

        const outBuf = await readFile(outputPath);
        const preprocessedRoot = await this.#driveService.ensureFolder(
          rootFolderId,
          preprocessedName
        );
        const petFolder = await this.#driveService.ensureFolder(
          preprocessedRoot.id,
          queueRow.folder_name
        );

        const uploaded = await this.#driveService.uploadFileBuffer({
          parentFolderId: petFolder.id,
          name: outputFileName,
          buffer: outBuf,
          mimeType,
        });

        const fileSize = outBuf.length;
        const drivePath = `/${preprocessedName}/${queueRow.folder_name}/${outputFileName}`;

        // const newAsset = await this.#dbService.upsertMediaAsset({
        //   folder_name: queueRow.folder_name,
        //   folder_id: petFolder.id,
        //   pet_id: queueRow.pet_id,
        //   file_id: uploaded.id,
        //   file_name: outputFileName,
        //   media_type: "video",
        //   mime_type: mimeType,
        //   drive_path: drivePath,
        //   file_size: fileSize,
        //   status: VIDEO_STATUSES.PREPROCESSING_COMPLETED,
        // });

        await this.#dbService.updateAssetStatusById(
          queueRow.drive_media_asset_id,
          VIDEO_STATUSES.PREPROCESSING_COMPLETED
        );
        await this.#dbService.completeVideoQueueRow(queueRow.id);

        const collectionId = await this.#dbService.getCollectionIdForAsset(queueRow.drive_media_asset_id);

        entry.outcome = "completed";
        entry.newFileId = uploaded.id;
        entry.newAssetId = null;
        processed += 1;

        try {
          const sourceInfo = {
            drive_media_asset_id: queueRow.drive_media_asset_id,
            file_id: queueRow.file_id,
            file_name: queueRow.file_name,
          };
          await this.#dbService.insertGeneratedVideo({
            pet_id: queueRow.pet_id,
            source_drive_media_asset_id: queueRow.drive_media_asset_id,
            source_file_id: queueRow.file_id,
            source_drive_path: queueRow.drive_path ?? null,
            generated_drive_file_id: uploaded.id,
            generated_file_name: outputFileName,
            drive_path: drivePath,
            mime_type: mimeType,
            file_size: fileSize,
            status: GENERATED_VIDEO_STATUS.COMPLETED,
            pet_media_collection_id: collectionId,
            source_assets_json: [sourceInfo],
          });
        } catch (persistErr) {
          this.#logger.error(`generated_videos insert failed queue=${queueRow.id}`, {
            message: persistErr.message,
          });
        }

        if (collectionId) {
          try {
            await this.#dbService.resolveCollectionVideoStatus(collectionId);
          } catch (e) {
            this.#logger.error(`resolveCollectionVideoStatus failed collection=${collectionId}`, { message: e.message });
          }
        }
      } catch (err) {
        this.#logger.error(`Video queue item failed id=${queueRow.id}`, {
          message: err.message,
        });
        try {
          await this.#dbService.failVideoQueueRow(queueRow.id);
          await this.#dbService.updateAssetStatusById(
            queueRow.drive_media_asset_id,
            VIDEO_STATUSES.PREPROCESSING_FAILED
          );
        } catch (e2) {
          this.#logger.error("Cleanup after failure also failed", { message: e2.message });
        }
        let failCollectionId;
        try {
          failCollectionId = await this.#dbService.getCollectionIdForAsset(queueRow.drive_media_asset_id);
        } catch { /* ignore */ }

        try {
          await this.#dbService.insertGeneratedVideo({
            pet_id: queueRow.pet_id,
            source_drive_media_asset_id: queueRow.drive_media_asset_id,
            source_file_id: queueRow.file_id,
            source_drive_path: queueRow.drive_path ?? null,
            generated_file_name: `(failed)-${queueRow.file_name}`,
            status: GENERATED_VIDEO_STATUS.FAILED,
            error_message: err.message || String(err),
            pet_media_collection_id: failCollectionId ?? null,
            source_assets_json: [{
              drive_media_asset_id: queueRow.drive_media_asset_id,
              file_id: queueRow.file_id,
              file_name: queueRow.file_name,
            }],
          });
        } catch (persistErr) {
          this.#logger.error(`generated_videos failed-row insert error queue=${queueRow.id}`, {
            message: persistErr.message,
          });
        }

        if (failCollectionId) {
          try {
            await this.#dbService.resolveCollectionVideoStatus(failCollectionId);
          } catch (e) {
            this.#logger.error(`resolveCollectionVideoStatus failed collection=${failCollectionId}`, { message: e.message });
          }
        }

        entry.outcome = "failed";
        entry.error = err.message;
      } finally {
        await rm(workDir, { recursive: true, force: true }).catch(() => {});
      }

      results.push(entry);
    }

    return { processed, results };
  }
}
