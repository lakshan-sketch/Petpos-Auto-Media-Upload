# API Reference

Base URL: `http://localhost:6000`

All endpoints return JSON. Errors always follow the format:

```json
{ "success": false, "error": "Error description here" }
```

---

## Table of Contents

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/health` | Server health check |
| GET | `/api/drive/files` | List all files in root Drive folder |
| GET | `/api/drive/files/images` | List only image files |
| GET | `/api/drive/files/:fileId` | Get single file metadata |
| GET | `/api/drive/folders` | List subfolders |
| GET | `/api/drive/tree` | Full recursive folder tree |
| GET | `/api/drive/pet-ids` | Extract pet IDs from folder names |
| POST | `/api/drive/sync` | Manually trigger sync job |
| GET | `/api/drive/sync/status` | Check cron job status |
| GET | `/api/pet/connectivity` | Diagnose Cognito + Petpos connectivity |
| POST | `/api/pet/process` | Full folder routing pipeline (main endpoint) |
| POST | `/api/pet/verify/:petId` | Verify a single pet ID in Petpos |
| POST | `/api/pet/intake` | ~~Deprecated~~ — alias for `/process` |
| GET | `/api/pet/collections` | All completed pet media collections with nested assets & generated media |
| GET | `/api/pet/collections/:petId` | Single pet media collection by pet ID with nested details |
| POST | `/api/media/generate-images` | Batch image generation: all eligible JPEGs → single LLM request per variation → `generated_images` + collection status |

---

## Health

### GET /api/health

```bash
curl http://localhost:6000/api/health
```

**Response `200`:**

```json
{
  "status": "ok",
  "timestamp": "2026-03-19T01:22:57.540Z"
}
```

---

## Drive — Files

### GET /api/drive/files

List all files in the root shared Google Drive folder.

```bash
curl http://localhost:6000/api/drive/files
```

**Response `200`:**

```json
{
  "success": true,
  "folderId": "1gxf326VD-hap9pDwwBOyCMj4YNKedE85",
  "count": 3,
  "files": [
    {
      "id": "1abc123def456",
      "name": "photo.jpg",
      "mimeType": "image/jpeg",
      "size": "245760",
      "createdTime": "2026-03-15T08:00:00.000Z",
      "modifiedTime": "2026-03-15T08:00:00.000Z"
    }
  ]
}
```

---

### GET /api/drive/files/images

List only image files (`image/*` MIME type) in the root folder.

```bash
curl http://localhost:6000/api/drive/files/images
```

**Response `200`:**

```json
{
  "success": true,
  "folderId": "1gxf326VD-hap9pDwwBOyCMj4YNKedE85",
  "count": 1,
  "files": [
    {
      "id": "1abc123def456",
      "name": "photo.jpg",
      "mimeType": "image/jpeg",
      "size": "245760",
      "createdTime": "2026-03-15T08:00:00.000Z",
      "modifiedTime": "2026-03-15T08:00:00.000Z"
    }
  ]
}
```

---

### GET /api/drive/files/:fileId

Get metadata for a specific file by its Drive file ID.

```bash
curl http://localhost:6000/api/drive/files/1abc123def456
```

**Response `200`:**

```json
{
  "success": true,
  "file": {
    "id": "1abc123def456",
    "name": "photo.jpg",
    "mimeType": "image/jpeg",
    "size": "245760",
    "createdTime": "2026-03-15T08:00:00.000Z",
    "modifiedTime": "2026-03-15T08:00:00.000Z",
    "imageMediaMetadata": {
      "width": 1920,
      "height": 1080
    }
  }
}
```

---

## Drive — Folders

### GET /api/drive/folders

List all subfolders inside the root shared folder.

```bash
curl http://localhost:6000/api/drive/folders
```

**Response `200`:**

```json
{
  "success": true,
  "folderId": "1gxf326VD-hap9pDwwBOyCMj4YNKedE85",
  "count": 3,
  "subfolders": [
    {
      "id": "1bPcZWAR-QWubBIyCQWCtdH7sG7YRP0Ze",
      "name": "F1 CAVAPOO 29986-AH",
      "mimeType": "application/vnd.google-apps.folder",
      "createdTime": "2026-03-10T10:00:00.000Z",
      "modifiedTime": "2026-03-15T12:00:00.000Z"
    },
    {
      "id": "2xYzABCDEFGH",
      "name": "GOLDEN 1256-GB",
      "mimeType": "application/vnd.google-apps.folder",
      "createdTime": "2026-03-11T10:00:00.000Z",
      "modifiedTime": "2026-03-14T12:00:00.000Z"
    }
  ]
}
```

---

### GET /api/drive/tree

Full recursive folder tree — includes all files and nested subfolders.

```bash
curl http://localhost:6000/api/drive/tree
```

**Response `200`:**

```json
{
  "success": true,
  "folderId": "1gxf326VD-hap9pDwwBOyCMj4YNKedE85",
  "fileCount": 0,
  "subfolderCount": 2,
  "files": [],
  "subfolders": [
    {
      "id": "1bPcZWAR-QWubBIyCQWCtdH7sG7YRP0Ze",
      "name": "F1 CAVAPOO 29986-AH",
      "type": "folder",
      "fileCount": 3,
      "subfolderCount": 0,
      "files": [
        {
          "id": "img1abc",
          "name": "front.jpg",
          "mimeType": "image/jpeg",
          "size": "320000"
        },
        {
          "id": "img2abc",
          "name": "side.jpg",
          "mimeType": "image/jpeg",
          "size": "280000"
        },
        {
          "id": "vid1abc",
          "name": "video.mp4",
          "mimeType": "video/mp4",
          "size": "15000000"
        }
      ],
      "subfolders": []
    }
  ]
}
```

---

## Drive — Pet ID Extraction

### GET /api/drive/pet-ids

Extract pet IDs from subfolder names using a regex pattern. Default pattern: `\d+-[A-Z]{2}` (matches IDs like `29986-AH`, `1256-GB`).

```bash
curl http://localhost:6000/api/drive/pet-ids
```

**With custom pattern:**

```bash
curl "http://localhost:6000/api/drive/pet-ids?pattern=\\d%7B4%2C5%7D-%5BA-Z%5D%7B2%2C3%7D"
```

**Response `200`:**

```json
{
  "success": true,
  "folderId": "1gxf326VD-hap9pDwwBOyCMj4YNKedE85",
  "pattern": "\\d+-[A-Z]{2}",
  "totalFolders": 3,
  "petIds": ["29986-AH", "1256-GB", "12345-BG"],
  "matched": 3,
  "unmatched": 0,
  "details": [
    {
      "folderId": "1bPcZWAR-QWubBIyCQWCtdH7sG7YRP0Ze",
      "folderName": "F1 CAVAPOO 29986-AH",
      "petId": "29986-AH",
      "matched": true
    },
    {
      "folderId": "2xYzABCDEFGH",
      "folderName": "GOLDEN 1256-GB",
      "petId": "1256-GB",
      "matched": true
    },
    {
      "folderId": "3qWeRTUVWXYZ",
      "folderName": "POODLE 12345-BG",
      "petId": "12345-BG",
      "matched": true
    }
  ]
}
```

---

## Drive — Sync

### POST /api/drive/sync

Manually trigger the Drive sync job.

```bash
curl -X POST http://localhost:6000/api/drive/sync
```

**Response `200` (success):**

```json
{
  "success": true,
  "folderId": "1gxf326VD-hap9pDwwBOyCMj4YNKedE85",
  "count": 5,
  "files": []
}
```

**Response `409` (already running):**

```json
{
  "success": false,
  "error": "Sync already in progress"
}
```

---

### GET /api/drive/sync/status

Check the cron job scheduler status.

```bash
curl http://localhost:6000/api/drive/sync/status
```

**Response `200`:**

```json
{
  "success": true,
  "jobs": {
    "drive-sync": {
      "scheduled": false,
      "running": false,
      "intervalMs": 300000
    }
  }
}
```

---

## Pet — Connectivity Diagnostics

### GET /api/pet/connectivity

Runs a full diagnostic check of the Cognito authentication and Petpos API connectivity. Use this to debug authentication issues.

```bash
curl http://localhost:6000/api/pet/connectivity
```

**Response `200` (healthy):**

```json
{
  "timestamp": "2026-03-19T01:26:51.427Z",
  "steps": {
    "cognito": {
      "region": "us-east-1",
      "clientId": "i46qj1...",
      "username": "Centralpups",
      "hasPassword": true,
      "hasClientSecret": true,
      "authenticated": true,
      "accessToken": {
        "preview": "eyJraWQiOiJIQWFpVHdBV3J5QjRr...",
        "length": 1037,
        "claims": {
          "sub": "5431e9a8-20f6-4728-ac7d-44cd60fde68b",
          "username": "Centralpups",
          "token_use": "access",
          "scope": "aws.cognito.signin.user.admin",
          "iss": "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_jLm7supqy",
          "client_id": "i46qj1khhj5hqh2p329968ol4",
          "exp": 1773887212,
          "expHuman": "2026-03-19T02:26:52.000Z"
        }
      },
      "idToken": {
        "preview": "eyJraWQiOiIwRXZwVlBNWmk5SGlk...",
        "length": 1057,
        "claims": {
          "sub": "5431e9a8-20f6-4728-ac7d-44cd60fde68b",
          "email": "centralpups@gmail.com",
          "username": "Centralpups",
          "token_use": "id",
          "iss": "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_jLm7supqy",
          "exp": 1773887212,
          "expHuman": "2026-03-19T02:26:52.000Z"
        }
      }
    },
    "petpos": {
      "url": "https://your-petpos-api.com/core/medicalrecord/findPetById",
      "statusCode": 200,
      "statusText": "OK",
      "latencyMs": 142,
      "authHeaderSent": "eyJraWQiOiJIQWFpVHdBV3J5QjRr...",
      "responseBody": { "petAvailable": false },
      "reachable": true,
      "authenticated": true
    }
  },
  "summary": {
    "cognitoAuth": "PASS",
    "petposReachable": "PASS",
    "petposAuthenticated": "PASS",
    "overall": "HEALTHY"
  }
}
```

**Response `503` (unhealthy — Petpos unreachable):**

```json
{
  "timestamp": "2026-03-19T01:26:51.427Z",
  "steps": {
    "cognito": {
      "authenticated": true
    },
    "petpos": {
      "reachable": false,
      "authenticated": false,
      "error": "fetch failed"
    }
  },
  "summary": {
    "cognitoAuth": "PASS",
    "petposReachable": "FAIL",
    "petposAuthenticated": "FAIL",
    "overall": "UNHEALTHY"
  }
}
```

**Response `503` (unhealthy — Cognito failed):**

```json
{
  "timestamp": "2026-03-19T01:26:51.427Z",
  "steps": {
    "cognito": {
      "authenticated": false,
      "error": "NotAuthorizedException: Incorrect username or password."
    },
    "petpos": {
      "reachable": false,
      "authenticated": false,
      "error": "fetch failed"
    }
  },
  "summary": {
    "cognitoAuth": "FAIL",
    "petposReachable": "FAIL",
    "petposAuthenticated": "FAIL",
    "overall": "UNHEALTHY"
  }
}
```

---

## Pet — Verify

### POST /api/pet/verify/:petId

Check whether a single pet ID exists in the Petpos system. Authenticates with Cognito and calls the Petpos `findPetById` API.

```bash
curl -X POST http://localhost:6000/api/pet/verify/29986-AH
```

**Response `200` (pet found):**

```json
{
  "success": true,
  "petId": "29986-AH",
  "petAvailable": true
}
```

**Response `200` (pet not found):**

```json
{
  "success": true,
  "petId": "99999-ZZ",
  "petAvailable": false
}
```

**Response `500` (auth failed):**

```json
{
  "success": false,
  "error": "Petpos API error (401): {\"status\":\"ERROR\",\"details\":\"cannot find user on database\"}"
}
```

---

## Pet — Folder Routing Pipeline

### POST /api/pet/process

The main pipeline. For each subfolder in the shared Google Drive root folder:

1. Extracts the pet ID from the folder name using the configured regex pattern
2. Validates the pet ID against the Petpos API
3. If the pet **exists** → moves the subfolder to `/incoming` inside the shared folder
4. If the pet **does not exist** → moves the subfolder to `/pet-not-found` inside the shared folder

The `/incoming` and `/pet-not-found` destination folders are automatically created in Drive if they don't already exist.

```bash
curl -X POST http://localhost:6000/api/pet/process \
  -H "Content-Type: application/json"
```

**With custom regex pattern (optional body):**

```bash
curl -X POST http://localhost:6000/api/pet/process \
  -H "Content-Type: application/json" \
  -d '{"pattern": "\\d{4,5}-[A-Z]{2,3}"}'
```

**Response `200`:**

```json
{
  "success": true,
  "rootFolderId": "1gxf326VD-hap9pDwwBOyCMj4YNKedE85",
  "totalSubfolders": 3,
  "matchedPetIds": 3,
  "unmatchedFolders": 0,
  "movedToIncoming": 2,
  "movedToNotFound": 1,
  "errors": 0,
  "results": [
    {
      "folderName": "F1 CAVAPOO 29986-AH",
      "folderId": "1bPcZWAR-QWubBIyCQWCtdH7sG7YRP0Ze",
      "petId": "29986-AH",
      "petAvailable": true,
      "destination": "incoming",
      "destinationFolderId": "incomingFolderIdInDrive"
    },
    {
      "folderName": "GOLDEN 1256-GB",
      "folderId": "2xYzABCDEFGH",
      "petId": "1256-GB",
      "petAvailable": false,
      "destination": "pet-not-found",
      "destinationFolderId": "notFoundFolderIdInDrive"
    },
    {
      "folderName": "UNKNOWN FOLDER",
      "folderId": "3qWeRTUVWXYZ",
      "petId": null,
      "matched": false,
      "destination": null
    }
  ]
}
```

**Response `500` (error during processing):**

```json
{
  "success": false,
  "error": "Petpos API error (401): {\"status\":\"ERROR\",...}"
}
```

---

### POST /api/pet/intake _(deprecated)_

Alias for `POST /api/pet/process`. Will be removed in a future version.

```bash
curl -X POST http://localhost:6000/api/pet/intake \
  -H "Content-Type: application/json"
```

Response includes an additional `deprecated` flag:

```json
{
  "success": true,
  "deprecated": true,
  "useInstead": "POST /api/pet/process",
  "..."
}
```

---

## Pet — Media Collections

### GET /api/pet/collections

Returns all `pet_media_collection` rows where `status = 'media_processing_completed'`. Each collection includes its linked `drive_media_assets`, `generated_images`, and `generated_videos`.

```bash
curl http://localhost:6000/api/pet/collections
```

**Response `200`:**

```json
{
  "success": true,
  "count": 2,
  "collections": [
    {
      "id": 1,
      "pet_id": "6655-HG",
      "status": "media_processing_completed",
      "video_process_status": "completed",
      "image_process_status": "completed",
      "image_generation_status": "completed",
      "notes": "Intake from folder \"F1 CAVAPOO 6655-HG\"",
      "created_at": "2026-03-25T10:00:00.000Z",
      "updated_at": "2026-03-25T12:30:00.000Z",
      "drive_media_assets": [
        {
          "id": 10,
          "folder_name": "F1 CAVAPOO 6655-HG",
          "folder_id": "1AbCdEfGh",
          "pet_id": "6655-HG",
          "media_type": "image",
          "mime_type": "image/jpeg",
          "status": "quality-check-completed",
          "image_generate_status": "completed",
          "drive_path": "/incoming/F1 CAVAPOO 6655-HG/front.jpg",
          "file_size": 204800,
          "created_at": "2026-03-25T10:01:00.000Z",
          "updated_at": "2026-03-25T11:00:00.000Z"
        }
      ],
      "generated_images": [
        {
          "id": 5,
          "generated_drive_file_id": "1GenAbCdEfG",
          "generated_file_name": "6655-HG_batch_v1_1711360000000.jpg",
          "drive_path": "generated-images/6655-HG_batch_v1_1711360000000.jpg",
          "mime_type": "image/jpeg",
          "status": "completed",
          "variation_index": 1,
          "source_assets_json": [
            { "drive_media_asset_id": 10, "file_id": "1XyZ", "file_name": "front.jpg", "ranking": 92.5 }
          ],
          "pet_media_collection_id": 1,
          "created_at": "2026-03-25T12:00:00.000Z"
        }
      ],
      "generated_videos": [
        {
          "id": 3,
          "source_drive_media_asset_id": 11,
          "source_file_id": "1VidAbCdEfG",
          "source_drive_path": "/incoming/F1 CAVAPOO 6655-HG/clip.mp4",
          "generated_drive_file_id": "1MutAbCdEfG",
          "generated_file_name": "clip_muted.mp4",
          "drive_path": "/Videos-muted/F1 CAVAPOO 6655-HG/clip_muted.mp4",
          "mime_type": "video/mp4",
          "file_size": 5242880,
          "status": "completed",
          "source_assets_json": [
            { "drive_media_asset_id": 11, "file_id": "1VidAbCdEfG", "file_name": "clip.mp4" }
          ],
          "pet_media_collection_id": 1,
          "created_at": "2026-03-25T11:30:00.000Z"
        }
      ]
    },
    {
      "id": 2,
      "pet_id": "6957-HG",
      "status": "media_processing_completed",
      "video_process_status": "pending",
      "image_process_status": "pending",
      "image_generation_status": "pending",
      "notes": null,
      "created_at": "2026-03-26T08:00:00.000Z",
      "updated_at": "2026-03-26T09:00:00.000Z",
      "drive_media_assets": [],
      "generated_images": [],
      "generated_videos": []
    }
  ]
}
```

---

### GET /api/pet/collections/:petId

Returns the most recent `pet_media_collection` for the given `petId`, with nested `drive_media_assets`, `generated_images`, and `generated_videos`.

```bash
curl http://localhost:6000/api/pet/collections/6655-HG
```

**Response `200`:**

```json
{
  "success": true,
  "collection": {
    "id": 1,
    "pet_id": "6655-HG",
    "status": "media_processing_completed",
    "video_process_status": "completed",
    "image_process_status": "completed",
    "image_generation_status": "completed",
    "notes": "Intake from folder \"F1 CAVAPOO 6655-HG\"",
    "created_at": "2026-03-25T10:00:00.000Z",
    "updated_at": "2026-03-25T12:30:00.000Z",
    "drive_media_assets": [
      {
        "id": 10,
        "folder_name": "F1 CAVAPOO 6655-HG",
        "folder_id": "1AbCdEfGh",
        "pet_id": "6655-HG",
        "media_type": "image",
        "mime_type": "image/jpeg",
        "status": "quality-check-completed",
        "image_generate_status": "completed",
        "drive_path": "/incoming/F1 CAVAPOO 6655-HG/front.jpg",
        "file_size": 204800,
        "created_at": "2026-03-25T10:01:00.000Z",
        "updated_at": "2026-03-25T11:00:00.000Z"
      }
    ],
    "generated_images": [
      {
        "id": 5,
        "generated_drive_file_id": "1GenAbCdEfG",
        "generated_file_name": "6655-HG_batch_v1_1711360000000.jpg",
        "drive_path": "generated-images/6655-HG_batch_v1_1711360000000.jpg",
        "mime_type": "image/jpeg",
        "status": "completed",
        "variation_index": 1,
        "source_assets_json": [
          { "drive_media_asset_id": 10, "file_id": "1XyZ", "file_name": "front.jpg", "ranking": 92.5 }
        ],
        "pet_media_collection_id": 1,
        "created_at": "2026-03-25T12:00:00.000Z"
      }
    ],
    "generated_videos": [
      {
        "id": 3,
        "source_drive_media_asset_id": 11,
        "source_file_id": "1VidAbCdEfG",
        "source_drive_path": "/incoming/F1 CAVAPOO 6655-HG/clip.mp4",
        "generated_drive_file_id": "1MutAbCdEfG",
        "generated_file_name": "clip_muted.mp4",
        "drive_path": "/Videos-muted/F1 CAVAPOO 6655-HG/clip_muted.mp4",
        "mime_type": "video/mp4",
        "file_size": 5242880,
        "status": "completed",
        "source_assets_json": [
          { "drive_media_asset_id": 11, "file_id": "1VidAbCdEfG", "file_name": "clip.mp4" }
        ],
        "pet_media_collection_id": 1,
        "created_at": "2026-03-25T11:30:00.000Z"
      }
    ]
  }
}
```

**Response `404` (no collection for this pet):**

```json
{
  "success": false,
  "error": "No collection found for pet_id \"99999-ZZ\""
}
```

---

## Media Endpoints

### POST /api/media/scan-incoming

Scans every subfolder inside the `/incoming` Google Drive folder, collects all image and video files, and upserts their metadata into the `drive_media_assets` MySQL table.

**No request body required.**

```bash
curl -X POST http://localhost:6000/api/media/scan-incoming \
  -H "Content-Type: application/json"
```

**Success response (200):**

```json
{
  "success": true,
  "summary": {
    "foldersScanned": 3,
    "totalFiles": 12,
    "images": 9,
    "videos": 3,
    "others": 0,
    "upserted": 12
  }
}
```

| Field | Description |
|---|---|
| `foldersScanned` | Number of pet subfolders processed |
| `totalFiles` | Total media files encountered (images + videos) |
| `images` | Count of image files upserted |
| `videos` | Count of video files upserted |
| `others` | Files that didn't match image/* or video/* |
| `upserted` | Rows successfully inserted or updated in the DB |

**Error response (500):**

```json
{
  "success": false,
  "error": "connect ECONNREFUSED 127.0.0.1:3306"
}
```

---

### GET /api/media/assets

Retrieves media asset records from the `drive_media_assets` table with optional filters and pagination.

**Query parameters:**

| Param | Type | Default | Description |
|---|---|---|---|
| `pet_id` | string | — | Filter by pet ID (e.g. `29986-AH`) |
| `folder_id` | string | — | Filter by Google Drive folder ID |
| `limit` | number | `100` | Max rows to return |
| `offset` | number | `0` | Pagination offset |

**Example — all assets:**

```bash
curl http://localhost:6000/api/media/assets
```

**Example — filter by pet ID:**

```bash
curl "http://localhost:6000/api/media/assets?pet_id=29986-AH"
```

**Example — paginate:**

```bash
curl "http://localhost:6000/api/media/assets?limit=10&offset=20"
```

**Success response (200):**

```json
{
  "success": true,
  "total": 42,
  "count": 10,
  "limit": 10,
  "offset": 0,
  "assets": [
    {
      "id": 1,
      "folder_name": "29986-AH",
      "folder_id": "1AbCdEfGhIjKlMnOpQrStUvWxYz",
      "pet_id": "29986-AH",
      "file_id": "1XyZaBcDeFgHiJkLmNoPqRsTuVwX",
      "file_name": "front.jpg",
      "media_type": "image",
      "mime_type": "image/jpeg",
      "drive_path": "/incoming/29986-AH/front.jpg",
      "file_size": 204800,
      "gemini_response": null,
      "ranking": null,
      "status": "pending",
      "created_at": "2026-03-20T10:00:00.000Z",
      "updated_at": "2026-03-20T10:00:00.000Z"
    }
  ]
}
```

---

### POST /api/media/enqueue-pending

Reads `drive_media_assets` rows with `status = "pending"` in this order:

1. **`file_size` ascending** (smallest files first; rows with unknown `file_size` last)
2. Then `created_at`, then `id`

For each row:

- **image** → set `quality-check-queued`, **INSERT** into MySQL table **`image_process_queue`**
- **video** → set `preprocessing-queued`, **INSERT** into MySQL table **`video_process_queue`**
- **other** media types are skipped (left `pending`)

Each enqueue uses a **transaction** (update asset + insert queue row). `drive_media_asset_id` is unique per queue table (one queue row per asset).

Optional body limits how many **pending** rows are *considered* this run (still ordered by file size first):

```bash
curl -X POST http://localhost:6000/api/media/enqueue-pending \
  -H "Content-Type: application/json" \
  -d "{\"limit\": 50}"
```

Process all pending (no limit):

```bash
curl -X POST http://localhost:6000/api/media/enqueue-pending \
  -H "Content-Type: application/json" \
  -d "{}"
```

**Response (200)** includes `summary` (`scanned`, `imagesQueued`, `videosQueued`, `skippedOther`, `skippedNotPending`, `errors`, `order`) and `queues` (snapshot of both tables).

**Queue table columns (both):** `id`, `drive_media_asset_id`, `file_id`, `file_name`, `pet_id`, `folder_id`, `folder_name`, `mime_type`, `drive_path`, `file_size`, `row_status` (default **`pending`** for new rows), `created_at`.

**`image_process_queue.row_status` lifecycle (Vertex worker):** `pending` → `processing` → `completed` or `failed`.

**`video_process_queue.row_status` lifecycle (FFmpeg worker):** `pending` → `queued` (when claimed) → `completed` or `failed`.

---

### POST /api/media/process-image-queue

Processes up to **`limit`** rows from **`image_process_queue`** (FIFO by `id` among `pending` rows; uses `FOR UPDATE SKIP LOCKED` for safe concurrency on MySQL 8+).

For each row:

1. Atomically sets `row_status` from **`pending`** to **`processing`**
2. Downloads the file from Google Drive (`file_id`)
3. Calls **Vertex AI** model (default **`gemini-2.5-flash`**, region from `VERTEX_LOCATION`). The user turn includes the image plus the **full text** of **`prompt/image-quality-assessment.md`** (or `GEMINI_PROMPT_PATH`).
4. On success: saves JSON (or `{ rawText, parseError }` if parse fails) to **`drive_media_assets.gemini_response`**, sets **`ranking`** from `weighted_overall_score` when present, sets asset **`status`** to **`quality-check-completed`**, queue row **`completed`**
5. On error: queue row **`failed`**, asset **`quality-check-failed`**

**Environment (see `.env`):**

| Variable | Description |
|---|---|
| `VERTEX_PROJECT_ID` / `GCP_PROJECT_ID` | GCP project (optional if `project_id` is in the service account JSON) |
| `VERTEX_LOCATION` | e.g. `us-central1` |
| `VERTEX_GEMINI_MODEL` | Default `gemini-2.5-flash` |
| `GEMINI_PROMPT_PATH` | Path to quality-assessment prompt file sent with the image (default `./prompt/image-quality-assessment.md`) |
| `IMAGE_QUEUE_PROCESS_ENABLED` | `true` to run a background job (1 row per tick) |
| `IMAGE_QUEUE_PROCESS_INTERVAL_MS` | Default `60000` |

Requires **Vertex AI API** enabled and service account with **Vertex AI User** (or equivalent) on the project.

```bash
curl -X POST http://localhost:6000/api/media/process-image-queue \
  -H "Content-Type: application/json" \
  -d "{\"limit\": 3}"
```

**Response (200):**

```json
{
  "success": true,
  "processed": 2,
  "results": [
    {
      "queueId": 1,
      "driveMediaAssetId": 10,
      "file_id": "...",
      "file_name": "photo.jpg",
      "outcome": "completed",
      "error": null
    }
  ]
}
```

---

### POST /api/media/process-video-queue

Processes up to **`limit`** rows from **`video_process_queue`** (FIFO by **`created_at`**, then **`id`**, among `pending` rows; `FOR UPDATE SKIP LOCKED` on MySQL 8+).

For each row:

1. Atomically sets `row_status` from **`pending`** to **`queued`**
2. Downloads the file from Google Drive (`file_id`)
3. Runs **FFmpeg** to remove audio (tries **stream copy** `-c copy`; falls back to **H.264 + MP4** if needed). **FFmpeg** must be installed and on `PATH`, or set **`FFMPEG_PATH`**.
4. Ensures folders **`GOOGLE_DRIVE_FOLDER_ID` / `VIDEO_PREPROCESSED_FOLDER_NAME` / &lt;pet `folder_name`&gt;** on Drive, uploads the muted file there
5. **Upserts** a new **`drive_media_assets`** row for the muted file (`status`: **`preprocessing-completed`**), sets the **source** asset to **`preprocessing-completed`**, queue row **`completed`**
6. On error: queue row **`failed`**, source asset **`preprocessing-failed`**

| Variable | Description |
|---|---|
| `VIDEO_PREPROCESSED_FOLDER_NAME` | Folder under `GOOGLE_DRIVE_FOLDER_ID` for muted uploads (default `Videos-muted`) |
| `FFMPEG_PATH` | FFmpeg binary (default `ffmpeg`) |
| `VIDEO_QUEUE_PROCESS_ENABLED` | `true` to run background worker (1 row per tick) |
| `VIDEO_QUEUE_PROCESS_INTERVAL_MS` | Default `120000` |
| `DOWNLOAD_PATH` | Temp work dirs under `video-work/` |

```bash
curl -X POST http://localhost:6000/api/media/process-video-queue \
  -H "Content-Type: application/json" \
  -d "{\"limit\": 2}"
```

**Response (200):** same shape as image queue (`processed`, `results[]` with optional `newFileId`, `newAssetId` on success).

---

### GET /api/media/queues

Returns all rows from the MySQL queue tables:

- **`image_process_queue`** — ordered by `file_size`, then `id` (matches enqueue ordering)
- **`video_process_queue`** — ordered by **`created_at`**, then **`id`** (FIFO for the video worker)

```bash
curl http://localhost:6000/api/media/queues
```

> **Note:** Image queue draining uses `POST /api/media/process-image-queue` (or optional cron). Video preprocessing uses `POST /api/media/process-video-queue` (or optional cron). Both use `SKIP LOCKED` where supported (MySQL 8+).

---

### GET /api/media/progress/:petId

Use when a user selects a **Puppy / Pet ID** in Petpos: returns every media file for that `pet_id`, each with `status`, plus aggregate `byStatus` counts.

```bash
curl "http://localhost:6000/api/media/progress/29986-AH"
```

**Image workflow statuses:** `pending`, `quality-check-queued`, `quality-check-completed`, `quality-check-failed`, `generate-new-image-queued`, `generate-new-image-failed`, `generate-new-image-completed`

**Video workflow statuses:** `pending`, `preprocessing-queued`, `preprocessing-completed`, `preprocessing-failed`

---

### PATCH /api/media/assets/status

Updates a single row’s `status` (for workers or downstream services). Send either numeric DB `id` or Google Drive `file_id`:

```bash
curl -X PATCH http://localhost:6000/api/media/assets/status \
  -H "Content-Type: application/json" \
  -d "{\"id\": 1, \"status\": \"quality-check-completed\"}"
```

```bash
curl -X PATCH http://localhost:6000/api/media/assets/status \
  -H "Content-Type: application/json" \
  -d "{\"file_id\": \"1XyZaBcDeFgHiJkLmNoPqRsTuVwX\", \"status\": \"preprocessing-completed\"}"
```

`status` must be one of the valid image/video workflow values listed above.

---

### POST /api/media/generate-images

Selects `drive_media_assets` rows with `status = quality-check-completed`, `mime_type = image/jpeg`, `ranking` >= threshold, and empty `image_generate_status`; groups by `pet_id`; downloads **all** source images for each pet; sends them in a **single request** to the Vertex Gemini image model per variation; uploads results to the `generated-images` Drive folder; inserts `generated_images` rows with `source_assets_json` containing all source file details; and tracks `pet_media_collection.image_generation_status` (`pending` → `queued` → `completed` / `failed`).

**Body (optional):**

| Field | Type | Default | Description |
|---|---|---|---|
| `ranking_threshold` | number | env `IMAGE_GEN_RANKING_THRESHOLD` or 85 | Minimum ranking |
| `images_per_source` | number | env `IMAGE_GEN_IMAGES_PER_SOURCE` or 3 | Variations (LLM calls) per batch (max 20) |
| `max_source_assets` | number | env `IMAGE_GEN_MAX_SOURCE_ASSETS` or 20 | Max source assets to include |
| `pet_id` | string | — | Only this pet |

```bash
curl -X POST http://localhost:6000/api/media/generate-images \
  -H "Content-Type: application/json" \
  -d '{"pet_id": "6655-HG", "images_per_source": 3}'
```

**Response `200`:**

```json
{
  "success": true,
  "summary": {
    "ranking_threshold": 85,
    "variations_per_batch": 3,
    "max_source_assets": 20,
    "source_assets": 4,
    "pets": 1,
    "generated_files": 3,
    "failed_variations": 0,
    "drive_folder": "generated-images"
  },
  "by_pet": [
    {
      "pet_id": "6655-HG",
      "source_count": 4,
      "uploads": [
        {
          "variation_index": 1,
          "generated_images_id": 10,
          "drive_file_id": "1GenAbCd",
          "drive_path": "generated-images/6655-HG_batch_v1_1711360000000.jpg",
          "source_count": 4
        }
      ]
    }
  ]
}
```

**`generated_images.source_assets_json` example (all source files for the batch):**

```json
[
  { "drive_media_asset_id": 10, "file_id": "1abc", "file_name": "front.jpg", "ranking": 92.5 },
  { "drive_media_asset_id": 11, "file_id": "2def", "file_name": "side.jpg", "ranking": 88.0 },
  { "drive_media_asset_id": 12, "file_id": "3ghi", "file_name": "top.jpg", "ranking": 86.3 }
]
```

**Collection status lifecycle (`pet_media_collection.image_generation_status`):**

`pending` → `queued` (when LLM request is sent) → `completed` (all variations succeed) / `failed` (any variation fails)

---

## Database: `pet_media_collection` Status Columns

| Column | Default | Lifecycle |
|---|---|---|
| `video_process_status` | `pending` | `pending` → `queued` (video enters queue) → `completed` / `failed` (all videos terminal) |
| `image_process_status` | `pending` | `pending` → `queued` (image enters quality check queue) → `completed` / `failed` (all images terminal) |
| `image_generation_status` | `pending` | `pending` → `queued` (LLM request sent) → `completed` / `failed` |

## Database: `generated_images` / `generated_videos` — New Columns

| Column | Type | Description |
|---|---|---|
| `pet_media_collection_id` | INT NULL | FK → `pet_media_collection.id` (replaces per-asset FK) |
| `source_assets_json` | JSON NULL | Array of all source files used for this generation |

---

## Error Reference

| Status | Meaning |
|---|---|
| `200` | Success |
| `404` | Route not found |
| `409` | Conflict — sync already in progress |
| `500` | Internal server error |
| `503` | Service unhealthy (connectivity check only) |

**Standard error body:**

```json
{
  "success": false,
  "error": "Error description here"
}
```
