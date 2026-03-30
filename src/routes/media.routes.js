import { Router } from "express";
import { createLogger } from "../utils/logger.js";

const logger = createLogger("MediaRoutes");

export function createMediaRouter({
  mediaScanJob,
  dbService,
  mediaEnqueueService,
  imageQueueProcessJob,
  videoQueueProcessJob,
  imageGenerationJob,
}) {
  const router = Router();

  /**
   * POST /api/media/scan-incoming
   * Triggers a full scan of every subfolder in /incoming on Google Drive.
   * Upserts discovered media files into drive_media_assets.
   */
  router.post("/scan-incoming", async (_req, res) => {
    logger.info("POST /api/media/scan-incoming — triggered");
    try {
      const summary = await mediaScanJob.execute();
      res.json({ success: true, summary });
    } catch (err) {
      logger.error("scan-incoming failed", { message: err.message, stack: err.stack });
      res.status(500).json({ success: false, error: err.message });
    }
  });

  /**
   * GET /api/media/assets
   * Query stored media assets.
   *
   * Query params:
   *   pet_id    — filter by pet ID
   *   folder_id — filter by Google Drive folder ID
   *   limit     — max rows to return (default 100)
   *   offset    — pagination offset (default 0)
   */
  router.get("/assets", async (req, res) => {
    const { pet_id, folder_id, limit, offset } = req.query;
    logger.info("GET /api/media/assets", { pet_id, folder_id, limit, offset });

    try {
      const opts = {
        petId: pet_id || undefined,
        folderId: folder_id || undefined,
        limit: limit ? parseInt(limit, 10) : 100,
        offset: offset ? parseInt(offset, 10) : 0,
      };

      const [assets, total] = await Promise.all([
        dbService.getAssets(opts),
        dbService.countAssets({ petId: opts.petId, folderId: opts.folderId }),
      ]);

      res.json({
        success: true,
        total,
        count: assets.length,
        limit: opts.limit,
        offset: opts.offset,
        assets,
      });
    } catch (err) {
      logger.error("GET /api/media/assets failed", { message: err.message });
      res.status(500).json({ success: false, error: err.message });
    }
  });

  /**
   * POST /api/media/enqueue-pending
   * Loads rows with status=pending (by file size, then time), updates status to *-queued,
   * INSERTs into image_process_queue or video_process_queue.
   *
   * Body (optional): { "limit": 100 }
   */
  router.post("/enqueue-pending", async (req, res) => {
    const limit = req.body?.limit != null ? parseInt(String(req.body.limit), 10) : undefined;
    logger.info("POST /api/media/enqueue-pending", { limit: limit ?? "all" });
    try {
      const summary = await mediaEnqueueService.enqueuePending(
        Number.isFinite(limit) ? { limit } : {}
      );
      const queues = await mediaEnqueueService.getQueueSnapshot();
      res.json({
        success: true,
        summary,
        queues,
      });
    } catch (err) {
      logger.error("enqueue-pending failed", { message: err.message, stack: err.stack });
      res.status(500).json({ success: false, error: err.message });
    }
  });

  /**
   * GET /api/media/queues
   * Snapshot of MySQL queue tables (depth + rows), ordered by file_size then id.
   */
  router.get("/queues", async (_req, res) => {
    try {
      const snapshot = await mediaEnqueueService.getQueueSnapshot();
      res.json({ success: true, ...snapshot });
    } catch (err) {
      logger.error("GET /api/media/queues failed", { message: err.message });
      res.status(500).json({ success: false, error: err.message });
    }
  });

  /**
   * POST /api/media/generate-images
   * Selects drive_media_assets with status quality-check-completed, mime image/jpeg, ranking >= threshold;
   * groups by pet_id; downloads ALL source images for each pet and sends them in a SINGLE request
   * per variation to Vertex Gemini image model; uploads under folder generated-images;
   * inserts generated_images rows with source_assets_json and pet_media_collection_id;
   * tracks pet_media_collection.image_generation_status (pending → queued → completed/failed).
   *
   * Body (optional):
   *   ranking_threshold   — min ranking (default from env IMAGE_GEN_RANKING_THRESHOLD or 85)
   *   images_per_source   — number of variation calls per batch (default IMAGE_GEN_IMAGES_PER_SOURCE or 3, max 20)
   *   max_source_assets   — cap on source rows this run (default IMAGE_GEN_MAX_SOURCE_ASSETS or 20)
   *   pet_id              — only this pet_id
   */
  router.post("/generate-images", async (req, res) => {
    const b = req.body ?? {};
    logger.info("POST /api/media/generate-images", {
      ranking_threshold: b.ranking_threshold,
      images_per_source: b.images_per_source,
      max_source_assets: b.max_source_assets,
      pet_id: b.pet_id,
    });
    try {
      const result = await imageGenerationJob.execute({
        ranking_threshold: b.ranking_threshold,
        images_per_source: b.images_per_source,
        max_source_assets: b.max_source_assets,
        pet_id: b.pet_id,
      });
      res.json({ success: true, ...result });
    } catch (err) {
      logger.error("generate-images failed", { message: err.message, stack: err.stack });
      res.status(500).json({ success: false, error: err.message });
    }
  });

  /**
   * POST /api/media/process-image-queue
   * Claims up to `limit` rows from image_process_queue (pending → processing → completed|failed),
   * calls Vertex Gemini, writes drive_media_assets.gemini_response + ranking, sets asset status.
   *
   * Body (optional): { "limit": 1 } — default 1, max 50.
   */
  router.post("/process-image-queue", async (req, res) => {
    const raw = req.body?.limit;
    const limit = raw != null ? parseInt(String(raw), 10) : 1;
    logger.info("POST /api/media/process-image-queue", { limit });
    try {
      const { processed, results } = await imageQueueProcessJob.execute({
        limit: Number.isFinite(limit) ? limit : 1,
      });
      res.json({ success: true, processed, results });
    } catch (err) {
      logger.error("process-image-queue failed", { message: err.message, stack: err.stack });
      res.status(500).json({ success: false, error: err.message });
    }
  });

  /**
   * POST /api/media/process-video-queue
   * Claims up to `limit` rows from video_process_queue (pending → queued → completed|failed),
   * FFmpeg mutes audio, uploads to Drive under VIDEO_PREPROCESSED_FOLDER_NAME / pet folder,
   * inserts new drive_media_assets row for the muted file, sets source asset to preprocessing-completed.
   *
   * Body (optional): { "limit": 1 } — default 1, max 50.
   */
  router.post("/process-video-queue", async (req, res) => {
    const raw = req.body?.limit;
    const limit = raw != null ? parseInt(String(raw), 10) : 1;
    logger.info("POST /api/media/process-video-queue", { limit });
    try {
      const { processed, results } = await videoQueueProcessJob.execute({
        limit: Number.isFinite(limit) ? limit : 1,
      });
      res.json({ success: true, processed, results });
    } catch (err) {
      logger.error("process-video-queue failed", { message: err.message, stack: err.stack });
      res.status(500).json({ success: false, error: err.message });
    }
  });

  /**
   * GET /api/media/progress/:petId
   * Per-puppy progress: all media files with status + aggregate counts by status.
   */
  router.get("/progress/:petId", async (req, res) => {
    const petId = req.params.petId;
    logger.info("GET /api/media/progress/:petId", { petId });
    try {
      const progress = await dbService.getPetMediaProgress(petId);
      res.json({ success: true, progress });
    } catch (err) {
      logger.error("GET /api/media/progress failed", { message: err.message });
      res.status(500).json({ success: false, error: err.message });
    }
  });

  /**
   * PATCH /api/media/assets/status
   * Advance workflow status (workers / Petpos callbacks). Body: { "id": 1, "status": "quality-check-completed" }
   * or { "file_id": "driveFileId", "status": "..." }.
   */
  router.patch("/assets/status", async (req, res) => {
    const { id, file_id, status } = req.body ?? {};
    logger.info("PATCH /api/media/assets/status", { id, file_id, status });
    try {
      const result = await dbService.updateAssetStatus({ id, file_id, status });
      if (result.error) {
        res.status(400).json({ success: false, error: result.error });
        return;
      }
      res.json({ success: true, asset: result.row });
    } catch (err) {
      logger.error("PATCH /api/media/assets/status failed", { message: err.message });
      res.status(500).json({ success: false, error: err.message });
    }
  });

  return router;
}
