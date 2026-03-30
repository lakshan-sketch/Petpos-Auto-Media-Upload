# Application Workflow

## Project Structure

```
src/
  index.js                    ← Entry point (Step 1)
  config/index.js             ← Configuration loader (Step 2)
  services/
    auth.service.js           ← Google authentication (Step 3)
    drive.service.js          ← Google Drive API calls (Step 4)
    gemini.service.js         ← Gemini AI - Phase 2 (future)
  jobs/
    drive-sync.job.js         ← Business logic layer (Step 5)
  routes/
    drive.routes.js           ← API endpoint handlers (Step 6)
  server.js                   ← Express server setup (Step 7)
  utils/
    logger.js                 ← Logging utility
    scheduler.js              ← Cron job scheduler
    file.utils.js             ← File helpers
```

---

## How It Works — Step by Step

### Step 1: Application Starts (`src/index.js`)

When you run `yarn start`, Node.js executes `src/index.js`.

```
yarn start
  → node src/index.js
    → bootstrap() is called
```

`bootstrap()` does this in order:

1. Loads `.env` file into `process.env` (via `dotenv`)
2. Creates `AppConfig` — reads env vars, validates them
3. Creates `AuthService` — holds path to Google credentials
4. Creates `DriveService` — will talk to Google Drive API
5. Creates `GeminiService` — stub for future Phase 2
6. Creates `DriveSyncJob` — business logic that uses DriveService
7. Creates `Scheduler` — registers the cron job (disabled by default)
8. Creates Express server — mounts all routes
9. Starts listening on the configured port (default: 6000)

---

### Step 2: Configuration (`src/config/index.js`)

Reads these values from `.env`:

```
GOOGLE_SERVICE_ACCOUNT_KEY_PATH  → path to GCP JSON key
GOOGLE_DRIVE_FOLDER_ID           → which Drive folder to access
PORT                             → server port (default 3000)
DRIVE_SYNC_ENABLED               → auto-start cron? (true/false)
DRIVE_SYNC_INTERVAL_MS           → cron interval in ms (default 300000 = 5 min)
LOG_LEVEL                        → info / debug / warn / error
DB_HOST / DB_PORT / DB_NAME      → MySQL (default port 3306, DB `auto-upload-media`)
DB_USER / DB_PASSWORD            → MySQL credentials (e.g. root)
VERTEX_LOCATION / VERTEX_GEMINI_MODEL → Vertex AI Gemini (`gemini-2.5-flash`)
GEMINI_PROMPT_PATH                 → image quality prompt file (default `./prompt/image-quality-assessment.md`)
VERTEX_PROJECT_ID / GCP_PROJECT_ID   → optional if `project_id` is in the service account JSON
IMAGE_QUEUE_PROCESS_ENABLED      → optional cron to auto-run `process-image-queue`
VIDEO_PREPROCESSED_FOLDER_NAME   → Drive subfolder for FFmpeg-muted videos (default `Videos-muted`)
FFMPEG_PATH                      → FFmpeg binary (default `ffmpeg`; must be on PATH or set explicitly)
VIDEO_QUEUE_PROCESS_ENABLED    → optional cron to auto-run `process-video-queue`
VIDEO_QUEUE_PROCESS_INTERVAL_MS → default 120000 ms
```

Validates:
- Service account key file exists on disk
- Folder ID is not empty

---

### Step 3: Authentication (`src/services/auth.service.js`)

- Reads the GCP service account JSON key file
- Creates a `GoogleAuth` client with `drive.readonly` scope
- This auth client is reused for all Google API calls
- Authentication happens **lazily** — only when the first API call is made

---

### Step 4: Google Drive Service (`src/services/drive.service.js`)

This is the **low-level** layer that talks directly to the Google Drive API.

Methods available:

| Method | What it does |
|---|---|
| `listFiles(folderId)` | List all files in a folder (paginated) |
| `listImageFiles(folderId)` | List only image files in a folder |
| `listSubfolders(folderId)` | List only subfolders in a folder |
| `listFolderTree(folderId)` | Recursively get full folder structure |
| `downloadFile(fileId)` | Download a file as a buffer |
| `getFileMetadata(fileId)` | Get detailed metadata for one file |

---

### Step 5: Drive Sync Job (`src/jobs/drive-sync.job.js`)

This is the **business logic** layer. It uses `DriveService` and adds:

- Folder ID from config (so routes don't need to know it)
- Logging of results
- Guard against overlapping runs (`isRunning` flag)

Methods:

| Method | What it does |
|---|---|
| `syncFolderFiles()` | List all files in the configured folder |
| `syncSubfolders()` | List subfolders in the configured folder |
| `syncFolderTree()` | Get full recursive folder tree |
| `syncImageFiles()` | List only images |
| `downloadImages()` | Download all images to disk |
| `execute()` | Main entry for cron — runs syncFolderFiles with overlap guard |

---

### Step 6: API Routes (`src/routes/drive.routes.js`)

Routes receive HTTP requests and call `DriveSyncJob` methods.

---

### Step 7: Express Server (`src/server.js`)

Assembles everything:

1. Creates Express app
2. Adds JSON body parser
3. Adds request logging middleware (logs every request)
4. Mounts health check route
5. Mounts drive routes under `/api/drive`
6. Adds 404 handler
7. Adds error handler
8. Starts listening

---

## Request Flow — What Happens When You Call an API

Example: `GET http://localhost:6000/api/drive/tree`

```
Browser/Postman
  │
  ▼
Express Server (server.js)
  │  ← logs: "GET /api/drive/tree"
  │
  ▼
Request Logger Middleware
  │  ← starts timer
  │
  ▼
Drive Routes (drive.routes.js)
  │  ← logs: "GET /api/drive/tree — requesting full folder tree"
  │
  ▼
DriveSyncJob.syncFolderTree() (drive-sync.job.js)
  │  ← logs: "Building folder tree from: <folderId>"
  │
  ▼
DriveService.listFolderTree() (drive.service.js)
  │
  ├─→ DriveService.listFiles(rootFolderId)
  │     │
  │     ▼
  │   AuthService.getDriveAuth() (auth.service.js)
  │     │  ← first call only: reads JSON key, authenticates
  │     │  ← logs: "Authenticating with Google service account..."
  │     │  ← logs: "Authentication successful."
  │     ▼
  │   Google Drive API → returns file list
  │
  ├─→ DriveService.listSubfolders(rootFolderId)
  │     ▼
  │   Google Drive API → returns subfolder list
  │
  ├─→ For EACH subfolder: DriveService.listFolderTree(subfolderId)
  │     │  (recursive — repeats the above for each subfolder)
  │     ▼
  │   Google Drive API → returns nested files & subfolders
  │
  ▼
Response built: { folderId, fileCount, subfolderCount, files, subfolders }
  │
  ▼
Drive Routes sends JSON response
  │  ← logs: "GET /api/drive/tree — success { rootFiles: 2, rootSubfolders: 3 }"
  │
  ▼
Request Logger Middleware
  │  ← logs: "GET /api/drive/tree 200 — 1500ms"
  │
  ▼
Browser/Postman receives response
```

---

## API Endpoints Summary

| Method | URL | Description |
|---|---|---|
| GET | `/api/health` | Health check |
| GET | `/api/drive/files` | List all files in root folder |
| GET | `/api/drive/files/images` | List only image files |
| GET | `/api/drive/files/:fileId` | Get metadata for a specific file |
| GET | `/api/drive/folders` | List subfolders in root folder |
| GET | `/api/drive/tree` | Full recursive folder tree with all contents |
| POST | `/api/drive/sync` | Manually trigger a sync job |
| GET | `/api/drive/sync/status` | Check cron job status |
| GET | `/api/pet/collections` | All completed `pet_media_collection` with nested assets & generated media |
| GET | `/api/pet/collections/:petId` | Single collection for a pet with nested details |
| POST | `/api/media/generate-images` | Batch image generation: all eligible sources → single LLM request per variation; tracks `image_generation_status` |
| POST | `/api/media/scan-incoming` | Scan `/incoming` subfolders → `drive_media_assets` |
| GET | `/api/media/assets` | List media DB rows (optional `pet_id`, `folder_id`) |
| POST | `/api/media/enqueue-pending` | Move `pending` → MySQL `image_process_queue` / `video_process_queue` + `*-queued` (order: file size ASC) |
| GET | `/api/media/queues` | List rows in `image_process_queue` and `video_process_queue` |
| POST | `/api/media/process-image-queue` | Vertex Gemini: drain `image_process_queue` → `gemini_response` / `ranking` / `quality-check-*` |
| GET | `/api/media/progress/:petId` | Per-puppy file list + counts by `status` |
| PATCH | `/api/media/assets/status` | Update one row’s workflow `status` |

Each `drive_media_assets` row has a `status` (default `pending`). Image and video pipelines use different status strings; see `postman.md`.

Each `pet_media_collection` row now tracks per-pipeline status: `video_process_status`, `image_process_status`, and `image_generation_status` (all default `pending`). `generated_images` and `generated_videos` link to `pet_media_collection` via `pet_media_collection_id` FK and include `source_assets_json` for tracing all source files used.

### Image queue + Vertex Gemini

1. **`POST /api/media/enqueue-pending`** moves eligible images from `drive_media_assets` into **`image_process_queue`** with `row_status = pending`.
2. **`POST /api/media/process-image-queue`** (or cron `IMAGE_QUEUE_PROCESS_ENABLED=true`) claims rows FIFO (`pending` → `processing`), downloads from Drive, calls **Vertex AI Gemini** with the image plus the **full contents** of `GEMINI_PROMPT_PATH` (default `prompt/image-quality-assessment.md`) in the user message, then writes **`drive_media_assets.gemini_response`** and optional **`ranking`**, and sets **`quality-check-completed`** or **`quality-check-failed`**.
3. Configure **`VERTEX_LOCATION`**, **`VERTEX_GEMINI_MODEL`**, and GCP project id (env or service account JSON).

---

## Dependency Injection Flow

```
index.js creates everything and injects dependencies:

AppConfig ─────────────────────────────┐
                                       │
AuthService(keyPath) ──┐               │
                       │               │
DriveService(authService) ──┐          │
                            │          │
DriveSyncJob(driveService, config) ──┐ │
                                     │ │
Scheduler ───────────────────────────┤ │
                                     │ │
Express Server(driveService,         │ │
               driveSyncJob,  ◄──────┘ │
               scheduler,              │
               config) ◄───────────────┘
```

No service creates its own dependencies. Everything is injected from `index.js`.
This makes it easy to swap, test, or extend any part independently.
