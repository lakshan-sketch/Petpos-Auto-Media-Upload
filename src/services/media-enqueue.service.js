import { createLogger } from "../utils/logger.js";
import { queuedStatusForMediaType } from "../queues/media-status.constants.js";
import {
  IMAGE_PROCESS_QUEUE_TABLE,
  VIDEO_PROCESS_QUEUE_TABLE,
} from "../queues/index.js";

/**
 * Moves DB rows from status=pending into MySQL queue tables (image_process_queue / video_process_queue)
 * and updates drive_media_assets status to *-queued. Pending rows are processed in order:
 * smallest file_size first (unknown size last), then created_at, id.
 */
export class MediaEnqueueService {
  #dbService;
  #logger;

  constructor({ dbService }) {
    this.#dbService = dbService;
    this.#logger = createLogger("MediaEnqueueService");
  }

  /**
   * @param {{ limit?: number }} opts — optional max pending rows to process this run
   */
  async enqueuePending(opts = {}) {
    const pending = await this.#dbService.getPendingAssetsOrdered(opts);
    const summary = {
      scanned: pending.length,
      imagesQueued: 0,
      videosQueued: 0,
      skippedOther: 0,
      skippedNotPending: 0,
      errors: 0,
      order: "file_size ASC (smallest first), then created_at, id",
    };

    for (const row of pending) {
      const nextStatus = queuedStatusForMediaType(row.media_type);
      if (!nextStatus) {
        summary.skippedOther += 1;
        this.#logger.warn(`Skip non image/video id=${row.id} media_type=${row.media_type}`);
        continue;
      }

      try {
        let result;
        if (row.media_type === "image") {
          result = await this.#dbService.tryMovePendingToImageQueue(row, nextStatus);
          if (result.ok) {
            summary.imagesQueued += 1;
            if (row.pet_media_collection_id) {
              await this.#dbService.updateCollectionImageProcessStatus(row.pet_media_collection_id, "queued");
            }
          } else if (result.reason === "not_pending") {
            summary.skippedNotPending += 1;
          }
        } else if (row.media_type === "video") {
          result = await this.#dbService.tryMovePendingToVideoQueue(row, nextStatus);
          if (result.ok) {
            summary.videosQueued += 1;
            if (row.pet_media_collection_id) {
              await this.#dbService.updateCollectionVideoProcessStatus(row.pet_media_collection_id, "queued");
            }
          } else if (result.reason === "not_pending") {
            summary.skippedNotPending += 1;
          }
        }
      } catch (err) {
        summary.errors += 1;
        this.#logger.error(`enqueue failed id=${row.id}`, { message: err.message });
      }
    }

    this.#logger.info("enqueuePending complete", summary);
    return summary;
  }

  async getQueueSnapshot() {
    const [imageItems, videoItems] = await Promise.all([
      this.#dbService.listImageProcessQueue(),
      this.#dbService.listVideoProcessQueue(),
    ]);

    return {
      image_process_queue: {
        name: IMAGE_PROCESS_QUEUE_TABLE,
        table: IMAGE_PROCESS_QUEUE_TABLE,
        depth: imageItems.length,
        items: imageItems,
      },
      video_process_queue: {
        name: VIDEO_PROCESS_QUEUE_TABLE,
        table: VIDEO_PROCESS_QUEUE_TABLE,
        depth: videoItems.length,
        items: videoItems,
      },
    };
  }
}
