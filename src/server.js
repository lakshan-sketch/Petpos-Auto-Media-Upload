import express from "express";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { createDriveRouter } from "./routes/drive.routes.js";
import { createPetRouter } from "./routes/pet.routes.js";
import { createMediaRouter } from "./routes/media.routes.js";
import { createLogger } from "./utils/logger.js";

const logger = createLogger("Server");
const __dirname = dirname(fileURLToPath(import.meta.url));
const publicDir = join(__dirname, "..", "public");

export function createServer({
  driveService,
  driveSyncJob,
  petIntakeJob,
  petposService,
  cognitoService,
  mediaScanJob,
  mediaEnqueueService,
  imageQueueProcessJob,
  videoQueueProcessJob,
  imageGenerationJob,
  dbService,
  scheduler,
  config,
}) {
  const app = express();

  app.use(express.json());

  app.use((req, res, next) => {
    const start = Date.now();
    res.on("finish", () => {
      const elapsed = Date.now() - start;
      logger.info(`${req.method} ${req.originalUrl} ${res.statusCode} — ${elapsed}ms`);
    });
    next();
  });

  app.get("/api/health", (_req, res) => {
    logger.info("GET /api/health — health check requested");
    res.json({ status: "ok", timestamp: new Date().toISOString() });
  });

  app.use(express.static(publicDir));

  app.use("/api/drive", createDriveRouter({ driveSyncJob, driveService, scheduler }));
  app.use("/api/pet", createPetRouter({ petIntakeJob, petposService, cognitoService, dbService }));
  app.use(
    "/api/media",
    createMediaRouter({
      mediaScanJob,
      dbService,
      mediaEnqueueService,
      imageQueueProcessJob,
      videoQueueProcessJob,
      imageGenerationJob,
    })
  );

  app.use((req, res) => {
    logger.warn(`Route not found: ${req.method} ${req.originalUrl}`);
    res.status(404).json({ success: false, error: "Route not found" });
  });

  app.use((err, req, res, _next) => {
    logger.error(`Unhandled error on ${req.method} ${req.originalUrl}`, {
      error: err.message,
      stack: err.stack,
    });
    res.status(500).json({ success: false, error: "Internal server error" });
  });

  return {
    start() {
      const port = config.port;
      return new Promise((resolve) => {
        const server = app.listen(port, () => {
          logger.info(`Server running at http://localhost:${port}`);
          logger.info("Endpoints:");
          logger.info("  GET  /api/health");
          logger.info("  GET  /api/drive/files");
          logger.info("  GET  /api/drive/files/images");
          logger.info("  GET  /api/drive/files/:fileId");
          logger.info("  GET  /api/drive/files/:fileId/content  (binary; ?thumb=1)");
          logger.info("  GET  /gallery.html  (pet collections image browser)");
          logger.info("  GET  /api/drive/folders");
          logger.info("  GET  /api/drive/tree");
          logger.info("  GET  /api/drive/pet-ids");
          logger.info("  POST /api/drive/sync");
          logger.info("  GET  /api/drive/sync/status");
          logger.info("  GET  /api/pet/connectivity");
          logger.info("  POST /api/pet/process");
          logger.info("  POST /api/pet/verify/:petId");
          logger.info("  POST /api/pet/intake          (deprecated → use /process)");
          logger.info("  GET  /api/pet/collections");
          logger.info("  GET  /api/pet/collections/:petId");
          logger.info("  PATCH /api/pet/media-collection/:id");
          logger.info("  POST /api/media/scan-incoming");
          logger.info("  GET  /api/media/assets");
          logger.info("  POST /api/media/enqueue-pending");
          logger.info("  GET  /api/media/queues");
          logger.info("  GET  /api/media/progress/:petId");
          logger.info("  PATCH /api/media/assets/status");
          logger.info("  POST /api/media/generate-images");
          logger.info("  POST /api/media/process-image-queue");
          logger.info("  POST /api/media/process-video-queue");
          resolve(server);
        });
      });
    },
  };
}
