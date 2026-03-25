import { resolve } from "path";
import { existsSync, readFileSync } from "fs";

const DEFAULT_GEMINI_PROMPT = "./prompt/image-quality-assessment.md";
const DEFAULT_IMAGE_GENERATE_PROMPT = "./prompt/image-generate.md";

/**
 * Strip accidental inline notes from .env (e.g. `path  (Vertex note)` or `path # comment`).
 */
function sanitizeEnvFilePath(value) {
  if (value == null || typeof value !== "string") return "";
  let v = value.trim();
  if (!v) return "";
  v = v.replace(/\s+\([^)]*\)\s*$/, "").trim();
  const hash = v.indexOf(" #");
  if (hash !== -1) v = v.slice(0, hash).trim();
  return v;
}

class AppConfig {
  #config;

  constructor() {
    this.#config = this.#loadConfig();
    this.#validate();
  }

  #loadConfig() {
    const serviceAccountKeyPath = resolve(
      process.env.GOOGLE_SERVICE_ACCOUNT_KEY_PATH ||
        "./credentials/service-account.json"
    );

    let vertexProjectId =
      process.env.VERTEX_PROJECT_ID || process.env.GCP_PROJECT_ID || "";
    if (!vertexProjectId && existsSync(serviceAccountKeyPath)) {
      try {
        const key = JSON.parse(readFileSync(serviceAccountKeyPath, "utf-8"));
        vertexProjectId = key.project_id || "";
      } catch {
        /* ignore */
      }
    }

    return {
      google: {
        serviceAccountKeyPath,
        driveFolderId: process.env.GOOGLE_DRIVE_FOLDER_ID || "",
      },
      video: {
        preprocessedFolderName:
          process.env.VIDEO_PREPROCESSED_FOLDER_NAME || "Videos-muted",
          ffmpegPath: process.env.FFMPEG_PATH || "ffmpeg",
      },
      paths: {
        downloadDir: resolve(process.env.DOWNLOAD_PATH || "./downloads"),
      },
      port: parseInt(process.env.PORT, 10) || 3000,
      petIdPattern: process.env.PET_ID_PATTERN || "\\d+-[A-Z]{2}",
      cognito: {
        region: process.env.COGNITO_REGION || "us-east-1",
        userPoolId: process.env.COGNITO_USER_POOL_ID || "",
        clientId: process.env.COGNITO_CLIENT_ID || "",
        clientSecret: process.env.COGNITO_CLIENT_SECRET || "",
        username: process.env.COGNITO_USERNAME || "",
        password: process.env.COGNITO_PASSWORD || "",
      },
      petpos: {
        baseUrl: process.env.PETPOS_API_BASE_URL || "",
      },
      database: {
        host: process.env.DB_HOST || "localhost",
        port: parseInt(process.env.DB_PORT, 10) || 3306,
        name: process.env.DB_NAME || "auto-upload-media",
        user: process.env.DB_USER || "root",
        password: process.env.DB_PASSWORD || "",
      },
      vertex: {
        projectId: vertexProjectId,
        location: process.env.VERTEX_LOCATION || "us-central1",
        model: process.env.VERTEX_GEMINI_MODEL || "gemini-2.5-flash",
        promptPath: resolve(
          sanitizeEnvFilePath(process.env.GEMINI_PROMPT_PATH) || DEFAULT_GEMINI_PROMPT
        ),
        imageGenModel:
          process.env.VERTEX_IMAGE_GEN_MODEL || "gemini-2.5-flash-image",
        imageGenLocation:
          sanitizeEnvFilePath(process.env.VERTEX_IMAGE_GEN_LOCATION) ||
          process.env.VERTEX_LOCATION ||
          "us-central1",
        imageGeneratePromptPath: resolve(
          sanitizeEnvFilePath(process.env.IMAGE_GENERATE_PROMPT_PATH) ||
            DEFAULT_IMAGE_GENERATE_PROMPT
        ),
      },
      imageGeneration: {
        defaultRankingThreshold: (() => {
          const n = Number.parseFloat(process.env.IMAGE_GEN_RANKING_THRESHOLD || "85");
          return Number.isFinite(n) ? n : 85;
        })(),
        defaultImagesPerSource: (() => {
          const n = parseInt(process.env.IMAGE_GEN_IMAGES_PER_SOURCE || "3", 10);
          return Number.isFinite(n) && n > 0 ? n : 3;
        })(),
        defaultMaxSourceAssets: (() => {
          const n = parseInt(process.env.IMAGE_GEN_MAX_SOURCE_ASSETS || "20", 10);
          return Number.isFinite(n) && n > 0 ? n : 20;
        })(),
        generatedFolderName: process.env.IMAGE_GEN_DRIVE_FOLDER || "generated-images",
      },
      cron: {
        driveSyncEnabled: process.env.DRIVE_SYNC_ENABLED === "true",
        driveSyncIntervalMs:
          parseInt(process.env.DRIVE_SYNC_INTERVAL_MS, 10) || 5 * 60 * 1000,
        imageQueueProcessEnabled:
          process.env.IMAGE_QUEUE_PROCESS_ENABLED === "true",
        imageQueueProcessIntervalMs:
          parseInt(process.env.IMAGE_QUEUE_PROCESS_INTERVAL_MS, 10) || 60 * 1000,
        videoQueueProcessEnabled:
          process.env.VIDEO_QUEUE_PROCESS_ENABLED === "true",
        videoQueueProcessIntervalMs:
          parseInt(process.env.VIDEO_QUEUE_PROCESS_INTERVAL_MS, 10) || 120 * 1000,
      },
      logLevel: process.env.LOG_LEVEL || "info",
    };
  }

  #validate() {
    const { google } = this.#config;

    if (!existsSync(google.serviceAccountKeyPath)) {
      throw new Error(
        `Service account key not found at: ${google.serviceAccountKeyPath}. ` +
          `Set GOOGLE_SERVICE_ACCOUNT_KEY_PATH in your .env file.`
      );
    }

    if (!google.driveFolderId) {
      throw new Error(
        "GOOGLE_DRIVE_FOLDER_ID is required. Set it in your .env file."
      );
    }
  }

  get google() {
    return { ...this.#config.google };
  }

  get video() {
    return { ...this.#config.video };
  }

  get paths() {
    return { ...this.#config.paths };
  }

  get port() {
    return this.#config.port;
  }

  get petIdPattern() {
    return this.#config.petIdPattern;
  }

  get cognito() {
    return { ...this.#config.cognito };
  }

  get petpos() {
    return { ...this.#config.petpos };
  }

  get cron() {
    return { ...this.#config.cron };
  }

  get database() {
    return { ...this.#config.database };
  }

  get vertex() {
    return { ...this.#config.vertex };
  }

  get logLevel() {
    return this.#config.logLevel;
  }

  get imageGeneration() {
    return { ...this.#config.imageGeneration };
  }
}

let instance;

export function getConfig() {
  if (!instance) {
    instance = new AppConfig();
  }
  return instance;
}
