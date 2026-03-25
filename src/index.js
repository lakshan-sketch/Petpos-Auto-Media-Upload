import "dotenv/config";
import { getConfig } from "./config/index.js";
import { AuthService } from "./services/auth.service.js";
import { DriveService } from "./services/drive.service.js";
import { GeminiService } from "./services/gemini.service.js";
import { GeminiImageGenService } from "./services/gemini-image-gen.service.js";
import { CognitoService } from "./services/cognito.service.js";
import { PetposService } from "./services/petpos.service.js";
import { DbService } from "./services/db.service.js";
import { MediaEnqueueService } from "./services/media-enqueue.service.js";
import { DriveSyncJob } from "./jobs/drive-sync.job.js";
import { PetIntakeJob } from "./jobs/pet-intake.job.js";
import { MediaScanJob } from "./jobs/media-scan.job.js";
import { ImageQueueProcessJob } from "./jobs/image-queue-process.job.js";
import { VideoQueueProcessJob } from "./jobs/video-queue-process.job.js";
import { ImageGenerationJob } from "./jobs/image-generation.job.js";
import { Scheduler } from "./utils/scheduler.js";
import { getDbPool } from "./db/client.js";
import { runMigrations } from "./db/migrate.js";
import { createServer } from "./server.js";
import { createLogger } from "./utils/logger.js";

const logger = createLogger("Main");

async function bootstrap() {
  const config = getConfig();

  // Database
  const dbPool = getDbPool(config.database);
  await runMigrations(dbPool);

  const dbService = new DbService(dbPool);

  // Google / Drive
  const authService = new AuthService(config.google.serviceAccountKeyPath);
  const driveService = new DriveService(authService);
  const geminiService = new GeminiService({
    config,
    keyFilename: config.google.serviceAccountKeyPath,
  });
  const geminiImageGenService = new GeminiImageGenService({
    config,
    keyFilename: config.google.serviceAccountKeyPath,
  });

  // Auth / Petpos
  const cognitoService = new CognitoService(config);
  const petposService = new PetposService({ cognitoService, config });

  // Jobs
  const driveSyncJob = new DriveSyncJob({ driveService, config });
  const petIntakeJob = new PetIntakeJob({ driveService, petposService, dbService, config });
  const mediaScanJob = new MediaScanJob({ driveService, dbService, config });
  const mediaEnqueueService = new MediaEnqueueService({ dbService });
  const imageQueueProcessJob = new ImageQueueProcessJob({
    dbService,
    driveService,
    geminiService,
  });
  const videoQueueProcessJob = new VideoQueueProcessJob({
    dbService,
    driveService,
    config,
  });
  const imageGenerationJob = new ImageGenerationJob({
    dbService,
    driveService,
    geminiImageGenService,
    config,
  });

  const scheduler = new Scheduler();

  scheduler.register(
    "drive-sync",
    () => driveSyncJob.execute(),
    config.cron.driveSyncIntervalMs
  );

  scheduler.register(
    "image-queue-process",
    () => imageQueueProcessJob.execute({ limit: 1 }),
    config.cron.imageQueueProcessIntervalMs
  );

  if (config.cron.driveSyncEnabled) {
    scheduler.start("drive-sync");
  }

  if (config.cron.imageQueueProcessEnabled) {
    scheduler.start("image-queue-process");
  }

  scheduler.register(
    "video-queue-process",
    () => videoQueueProcessJob.execute({ limit: 1 }),
    config.cron.videoQueueProcessIntervalMs
  );

  if (config.cron.videoQueueProcessEnabled) {
    scheduler.start("video-queue-process");
  }

  const server = createServer({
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
  });

  await server.start();
}

bootstrap().catch((err) => {
  logger.error("Fatal error", { message: err.message, stack: err.stack });
  process.exit(1);
});
