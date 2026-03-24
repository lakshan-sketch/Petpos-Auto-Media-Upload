# Image Upload Automate

Node.js application to access Google Drive folders, list/download image files, and (Phase 2) analyze image quality using Gemini Flash 2.5.

## Setup

### 1. Prerequisites

- Node.js 18+
- A GCP project with the **Google Drive API** enabled
- A **service account** with a downloaded JSON key file
- A Google Drive folder shared with the service account email

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment

Copy `.env.example` to `.env` and fill in the values:

```bash
cp .env.example .env
```

| Variable | Description |
|---|---|
| `GOOGLE_SERVICE_ACCOUNT_KEY_PATH` | Path to your GCP service account JSON key |
| `GOOGLE_DRIVE_FOLDER_ID` | The ID of your Google Drive folder |
| `DOWNLOAD_PATH` | Local directory to download images into |
| `LOG_LEVEL` | `error`, `warn`, `info`, or `debug` |

> **Tip:** The folder ID is the last part of the Google Drive folder URL:
> `https://drive.google.com/drive/folders/<FOLDER_ID>`

### 4. Run

```bash
npm start
```

## Project Structure

```
src/
  config/          - Application configuration
  services/
    auth.service   - Google service account authentication
    drive.service  - Google Drive file operations
    gemini.service - (Phase 2) Gemini AI image quality analysis
  utils/
    logger         - Structured logging
    file.utils     - File system helpers
  app.js           - Application orchestrator
  index.js         - Entry point & dependency wiring
```

## Architecture

- **SOLID principles** — each service has a single responsibility, dependencies are injected
- **Dependency Injection** — services receive their dependencies via constructor
- **Open/Closed** — `GeminiService` is stubbed and ready for Phase 2 without changing existing code
