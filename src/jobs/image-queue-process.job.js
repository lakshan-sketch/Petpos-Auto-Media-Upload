import { createLogger } from "../utils/logger.js";
import { IMAGE_STATUSES } from "../queues/media-status.constants.js";
import { extractWeightedOverallScore } from "../services/gemini.service.js";

/**
 * Drains image_process_queue: claim pending → processing, download from Drive,
 * Vertex Gemini quality check, save gemini_response + ranking, mark completed.
 */
export class ImageQueueProcessJob {
  #dbService;
  #driveService;
  #geminiService;
  #logger;

  constructor({ dbService, driveService, geminiService }) {
    this.#dbService = dbService;
    this.#driveService = driveService;
    this.#geminiService = geminiService;
    this.#logger = createLogger("ImageQueueProcessJob");
  }

  /**
   * @param {{ limit?: number }} opts
   */
  async execute(opts = {}) {
    const limit = Math.min(Math.max(1, opts.limit ?? 1), 50);
    const results = [];
    let processed = 0;

    for (let i = 0; i < limit; i += 1) {
      const queueRow = await this.#dbService.claimNextImageQueueRow();
      if (!queueRow) {
        this.#logger.info(`No pending image queue rows (processed ${processed})`);
        break;
      }

      const entry = {
        queueId: queueRow.id,
        driveMediaAssetId: queueRow.drive_media_asset_id,
        file_id: queueRow.file_id,
        file_name: queueRow.file_name,
        outcome: null,
        error: null,
      };

      try {
        const buffer = await this.#driveService.downloadFile(queueRow.file_id);
        const mimeType = queueRow.mime_type || undefined;

        const gemini = await this.#geminiService.analyzeImageQuality(
          buffer,
          queueRow.file_name,
          mimeType
        );
        console.log("*****************gemini******************", gemini);
        const rawRank = extractWeightedOverallScore(gemini.parsed);
        const ranking =
          rawRank != null ? Math.round(Number(rawRank) * 100) / 100 : null;
        const payloadForDb =
          gemini.parsed != null
            ? gemini.parsed
            : {
                rawText: gemini.rawText,
                parseError: gemini.parseError,
              };

        await this.#dbService.updateAssetGeminiResponse(
          queueRow.drive_media_asset_id,
          payloadForDb,
          ranking,
          IMAGE_STATUSES.QUALITY_CHECK_COMPLETED
        );

        await this.#dbService.completeImageQueueRow(queueRow.id);
        entry.outcome = "completed";
        processed += 1;

        try {
          const cid = await this.#dbService.getCollectionIdForAsset(queueRow.drive_media_asset_id);
          if (cid) await this.#dbService.resolveCollectionImageProcessStatus(cid);
        } catch (e) {
          this.#logger.error(`resolveCollectionImageProcessStatus failed`, { message: e.message });
        }
      } catch (err) {
        this.#logger.error(`Image queue item failed id=${queueRow.id}`, {
          message: err.message,
        });
        try {
          await this.#dbService.failImageQueueRow(queueRow.id);
          await this.#dbService.updateAssetStatusById(
            queueRow.drive_media_asset_id,
            IMAGE_STATUSES.QUALITY_CHECK_FAILED
          );
        } catch (e2) {
          this.#logger.error("Cleanup after failure also failed", { message: e2.message });
        }

        try {
          const cid = await this.#dbService.getCollectionIdForAsset(queueRow.drive_media_asset_id);
          if (cid) await this.#dbService.resolveCollectionImageProcessStatus(cid);
        } catch (e) {
          this.#logger.error(`resolveCollectionImageProcessStatus failed`, { message: e.message });
        }

        entry.outcome = "failed";
        entry.error = err.message;
      }

      results.push(entry);
    }

    return { processed, results };
  }
}
