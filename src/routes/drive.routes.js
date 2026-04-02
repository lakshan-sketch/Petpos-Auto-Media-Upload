import { Router } from "express";
import { createLogger } from "../utils/logger.js";

const logger = createLogger("DriveRoutes");

export function createDriveRouter({ driveSyncJob, driveService, scheduler }) {
  const router = Router();

  router.get("/files", async (_req, res) => {
    try {
      logger.info("GET /api/drive/files — requesting folder file list");
      const result = await driveSyncJob.syncFolderFiles();
      logger.info(`GET /api/drive/files — success`, {
        folderId: result.folderId,
        fileCount: result.count,
      });
      res.json({ success: true, ...result });
    } catch (err) {
      logger.error("GET /api/drive/files — failed", {
        error: err.message,
        stack: err.stack,
      });
      res.status(500).json({ success: false, error: err.message });
    }
  });

  router.get("/files/images", async (_req, res) => {
    try {
      logger.info("GET /api/drive/files/images — requesting image file list");
      const result = await driveSyncJob.syncImageFiles();
      logger.info(`GET /api/drive/files/images — success`, {
        folderId: result.folderId,
        imageCount: result.count,
      });
      res.json({ success: true, ...result });
    } catch (err) {
      logger.error("GET /api/drive/files/images — failed", {
        error: err.message,
        stack: err.stack,
      });
      res.status(500).json({ success: false, error: err.message });
    }
  });

  router.get("/folders", async (_req, res) => {
    try {
      logger.info("GET /api/drive/folders — requesting subfolder list");
      const result = await driveSyncJob.syncSubfolders();
      logger.info("GET /api/drive/folders — success", {
        folderId: result.folderId,
        subfolderCount: result.count,
      });
      res.json({ success: true, ...result });
    } catch (err) {
      logger.error("GET /api/drive/folders — failed", {
        error: err.message,
        stack: err.stack,
      });
      res.status(500).json({ success: false, error: err.message });
    }
  });

  router.get("/tree", async (_req, res) => {
    try {
      logger.info("GET /api/drive/tree — requesting full folder tree");
      const result = await driveSyncJob.syncFolderTree();
      logger.info("GET /api/drive/tree — success", {
        folderId: result.folderId,
        rootFiles: result.fileCount,
        rootSubfolders: result.subfolderCount,
      });
      res.json({ success: true, ...result });
    } catch (err) {
      logger.error("GET /api/drive/tree — failed", {
        error: err.message,
        stack: err.stack,
      });
      res.status(500).json({ success: false, error: err.message });
    }
  });

  router.get("/pet-ids", async (req, res) => {
    try {
      const patternOverride = req.query.pattern || null;
      logger.info("GET /api/drive/pet-ids — extracting pet IDs from subfolder names", {
        patternOverride: patternOverride || "using default",
      });
      const result = await driveSyncJob.extractPetIds(patternOverride);
      logger.info("GET /api/drive/pet-ids — success", {
        totalFolders: result.totalFolders,
        matched: result.matched,
        unmatched: result.unmatched,
        petIds: result.petIds,
      });
      res.json({ success: true, ...result });
    } catch (err) {
      logger.error("GET /api/drive/pet-ids — failed", {
        error: err.message,
        stack: err.stack,
      });
      res.status(500).json({ success: false, error: err.message });
    }
  });

  router.post("/sync", async (_req, res) => {
    try {
      logger.info("POST /api/drive/sync — manual trigger requested");
      const result = await driveSyncJob.execute();
      if (!result) {
        logger.warn("POST /api/drive/sync — skipped, sync already in progress");
        return res.status(409).json({ success: false, error: "Sync already in progress" });
      }
      logger.info("POST /api/drive/sync — success", {
        folderId: result.folderId,
        fileCount: result.count,
      });
      res.json({ success: true, ...result });
    } catch (err) {
      logger.error("POST /api/drive/sync — failed", {
        error: err.message,
        stack: err.stack,
      });
      res.status(500).json({ success: false, error: err.message });
    }
  });

  router.get("/sync/status", (_req, res) => {
    logger.info("GET /api/drive/sync/status — checking job status");
    const jobStatus = scheduler.getStatus();
    logger.info("GET /api/drive/sync/status — success", { jobs: jobStatus });
    res.json({ success: true, jobs: jobStatus });
  });

  /**
   * GET /api/drive/files/:fileId/content
   * Streams file bytes (use in <img src="...">). Query: thumb=1 uses Drive thumbnail when available.
   */
  router.get("/files/:fileId/content", async (req, res) => {
    const { fileId } = req.params;
    const thumb =
      req.query.thumb === "1" || req.query.thumb === "true" || req.query.thumb === "yes";
    logger.info(`GET /api/drive/files/${fileId}/content`, { thumb });
    try {
      const { buffer, mimeType } = await driveService.getFileBinary(fileId, { thumbnail: thumb });
      res.setHeader("Content-Type", mimeType);
      res.setHeader("Cache-Control", "private, max-age=300");
      res.send(buffer);
    } catch (err) {
      logger.error(`GET /api/drive/files/${fileId}/content — failed`, {
        error: err.message,
        stack: err.stack,
      });
      res.status(500).json({ success: false, error: err.message });
    }
  });

  router.get("/files/:fileId", async (req, res) => {
    try {
      const { fileId } = req.params;
      logger.info(`GET /api/drive/files/${fileId} — requesting file metadata`);
      const metadata = await driveService.getFileMetadata(fileId);
      logger.info(`GET /api/drive/files/${fileId} — success`, {
        fileName: metadata.name,
        mimeType: metadata.mimeType,
        size: metadata.size,
      });
      res.json({ success: true, file: metadata });
    } catch (err) {
      logger.error(`GET /api/drive/files/${req.params.fileId} — failed`, {
        error: err.message,
        stack: err.stack,
      });
      res.status(500).json({ success: false, error: err.message });
    }
  });

  /**
   * GET /api/drive/:fileId
   * Streams file binary (images & videos). Supports HTTP Range for video seeking.
   * React usage:  <img src="/api/drive/{fileId}" />  |  <video src="/api/drive/{fileId}" controls />
   */
  // router.get("/drive/:fileId", async (req, res) => {
  //   const { fileId } = req.params;
  //   logger.info(`GET /api/drive/${fileId} — streaming file`);
  //   try {
  //     const meta = await driveService.getFileMetadata(fileId);
  //    // const mimeType = meta.mimeType || "application/octet-stream";
  //    // const fileSize = meta.size ? parseInt(meta.size, 10) : 0;

  //     const { mimeType, size } = meta;
  //     const rangeHeader = req.headers.range;
  //     if (rangeHeader && mimeType.startsWith("video/") && fileSize > 0) {
  //       const [startStr, endStr] = rangeHeader.replace('bytes=', '').split('-');
  //       const start = parseInt(startStr, 10);
  //       const end = endStr ? parseInt(endStr, 10) : parseInt(size, 10) - 1;
  //       const chunkSize = end - start + 1;
  //       res.writeHead(206, {
  //         "Content-Range": `bytes ${start}-${end}/${fileSize}`,
  //         "Accept-Ranges": "bytes",
  //         "Content-Length": chunkSize,
  //         "Content-Type": mimeType,
  //         "Cache-Control": "public, max-age=3600",
  //       });

  //       const stream = await driveService.getFileStream(fileId, {
  //         rangeStart: start,
  //         rangeEnd: end,
  //       });
  //       stream.pipe(res);
  //     } else {
  //       res.setHeader('Content-Type', mimeType);
  //       res.setHeader('Content-Length', size);
  //       res.setHeader('Cache-Control', 'public, max-age=3600');
  //       const stream = await driveService.getFileStream(fileId);
  //       stream.pipe(res);
  //     }
  //   } catch (err) {
  //     logger.error(`GET /api/drive/${fileId} — failed`, {
  //       error: err.message,
  //       stack: err.stack,
  //     });
  //     res.status(500).json({ success: false, error: "Failed to fetch file from Drive" });
  //   }
  // });



  /**
 * GET /api/drive/:fileId
 * - Browser: supports range streaming
 * - Backend (?download=true): full stream (for Vimeo upload)
 */
router.get("/drive/:fileId", async (req, res) => {
  const { fileId } = req.params;
  const isDownload = req.query.download === "true"; // ✅ NEW

  logger.info(`GET /api/drive/${fileId} — streaming file`);

  try {
    const meta = await driveService.getFileMetadata(fileId);

    const mimeType = meta.mimeType || "application/octet-stream";
    const fileSize = meta.size ? parseInt(meta.size, 10) : 0; // ✅ FIXED

    const rangeHeader = req.headers.range;

    // ✅ Browser streaming (video seek support)
    if (!isDownload && rangeHeader && mimeType.startsWith("video/") && fileSize > 0) {
      const [startStr, endStr] = rangeHeader.replace("bytes=", "").split("-");
      const start = parseInt(startStr, 10);
      const end = endStr ? parseInt(endStr, 10) : fileSize - 1;

      const chunkSize = end - start + 1;

      res.writeHead(206, {
        "Content-Range": `bytes ${start}-${end}/${fileSize}`,
        "Accept-Ranges": "bytes",
        "Content-Length": chunkSize,
        "Content-Type": mimeType,
        "Cache-Control": "public, max-age=3600",
      });

      const stream = await driveService.getFileStream(fileId, {
        rangeStart: start,
        rangeEnd: end,
      });

      return stream.pipe(res);
    }

    // ✅ FULL STREAM (for Vimeo / backend)
    res.setHeader("Content-Type", mimeType);
    res.setHeader("Content-Length", fileSize);
    res.setHeader("Cache-Control", "public, max-age=3600");

    const stream = await driveService.getFileStream(fileId);
    stream.pipe(res);

  } catch (err) {
    logger.error(`GET /api/drive/${fileId} — failed`, {
      error: err.message,
      stack: err.stack,
    });

    res.status(500).json({
      success: false,
      error: "Failed to fetch file from Drive",
    });
  }
});

  return router;
}
