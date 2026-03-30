import { google } from "googleapis";
import { createLogger } from "../utils/logger.js";
import { isImageFile } from "../utils/file.utils.js";

/** Required for Shared drives (Team Drives) so list/get/create/update see items and parents. */
const SD_LIST = { supportsAllDrives: true, includeItemsFromAllDrives: true };
const SD_FILE = { supportsAllDrives: true };

export class DriveService {
  #authService;
  #drive;
  #logger;

  constructor(authService) {
    this.#authService = authService;
    this.#drive = null;
    this.#logger = createLogger("DriveService");
  }

  async #getDriveClient() {
    if (this.#drive) return this.#drive;

    const auth = await this.#authService.getDriveAuth();
    this.#drive = google.drive({ version: "v3", auth });
    return this.#drive;
  }

  async listFiles(folderId, { pageSize = 100, mimeTypeFilter } = {}) {
    const drive = await this.#getDriveClient();

    let query = `'${folderId}' in parents and trashed = false`;
    if (mimeTypeFilter) {
      query += ` and mimeType contains '${mimeTypeFilter}'`;
    }

    this.#logger.info(`Listing files in folder: ${folderId}`);

    const allFiles = [];
    let pageToken;

    do {
      const response = await drive.files.list({
        ...SD_LIST,
        q: query,
        pageSize,
        pageToken,
        fields: "nextPageToken, files(id, name, mimeType, size, createdTime, modifiedTime)",
      });

      const { files = [], nextPageToken } = response.data;
      allFiles.push(...files);
      pageToken = nextPageToken;

      this.#logger.debug(`Fetched ${files.length} files (total: ${allFiles.length})`);
    } while (pageToken);

    this.#logger.info(`Found ${allFiles.length} files in folder.`);
    return allFiles;
  }

  async listImageFiles(folderId) {
    const files = await this.listFiles(folderId, { mimeTypeFilter: "image/" });
    const imageFiles = files.filter((f) => isImageFile(f.name));
    this.#logger.info(`Found ${imageFiles.length} image files.`);
    return imageFiles;
  }

  async listSubfolders(folderId) {
    const drive = await this.#getDriveClient();

    const query = `'${folderId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
    this.#logger.info(`Listing subfolders in: ${folderId}`);

    const allFolders = [];
    let pageToken;

    do {
      const response = await drive.files.list({
        ...SD_LIST,
        q: query,
        pageSize: 100,
        pageToken,
        fields: "nextPageToken, files(id, name, mimeType, createdTime, modifiedTime)",
      });

      const { files = [], nextPageToken } = response.data;
      allFolders.push(...files);
      pageToken = nextPageToken;
    } while (pageToken);

    this.#logger.info(`Found ${allFolders.length} subfolders.`);
    return allFolders;
  }

  async listFolderTree(folderId, depth = 0) {
    const [files, subfolders] = await Promise.all([
      this.listFiles(folderId),
      this.listSubfolders(folderId),
    ]);

    const children = await Promise.all(
      subfolders.map(async (folder) => {
        const subtree = await this.listFolderTree(folder.id, depth + 1);
        return {
          id: folder.id,
          name: folder.name,
          type: "folder",
          createdTime: folder.createdTime,
          modifiedTime: folder.modifiedTime,
          ...subtree,
        };
      })
    );

    const folderFiles = files.filter(
      (f) => f.mimeType !== "application/vnd.google-apps.folder"
    );

    this.#logger.info(
      `Folder ${folderId}: ${folderFiles.length} files, ${children.length} subfolders (depth: ${depth})`
    );

    return {
      fileCount: folderFiles.length,
      subfolderCount: children.length,
      files: folderFiles,
      subfolders: children,
    };
  }

  async downloadFile(fileId) {
    const drive = await this.#getDriveClient();

    this.#logger.info(`Downloading file: ${fileId}`);

    const response = await drive.files.get(
      { fileId, alt: "media", ...SD_FILE },
      { responseType: "arraybuffer" }
    );

    return Buffer.from(response.data);
  }

  /**
   * Returns a readable stream from Google Drive for the given fileId.
   * Supports optional Range header for partial content (video seeking).
   * @param {string} fileId
   * @param {{ rangeStart?: number, rangeEnd?: number }} opts
   * @returns {Promise<import("stream").Readable>}
   */
  async getFileStream(fileId, { rangeStart, rangeEnd } = {}) {
    const drive = await this.#getDriveClient();

    const headers = {};
    if (rangeStart != null) {
      console.log('=====rangeStart=========', rangeStart);
      console.log('=====rangeEnd=========', rangeEnd);
      headers.Range = `bytes=${rangeStart}-${rangeEnd}`;
    }

    this.#logger.info(`Streaming file: ${fileId}`, { rangeStart, rangeEnd });

    const response = await drive.files.get(
      { fileId, alt: "media", ...SD_FILE },
      { responseType: "stream", headers }
    );

    return response.data;
  }

  async getFileMetadata(fileId) {
    const drive = await this.#getDriveClient();

    const response = await drive.files.get({
      ...SD_FILE,
      fileId,
      fields: "id, name, mimeType, size, createdTime, modifiedTime, imageMediaMetadata",
    });

    return response.data;
  }

  /**
   * Ensures a folder with the given name exists directly inside parentFolderId.
   * Returns the existing folder if found, otherwise creates it.
   */
  async ensureFolder(parentFolderId, folderName) {
    const drive = await this.#getDriveClient();

    const query = [
      `'${parentFolderId}' in parents`,
      `name = '${folderName}'`,
      `mimeType = 'application/vnd.google-apps.folder'`,
      `trashed = false`,
    ].join(" and ");

    const existing = await drive.files.list({
      ...SD_LIST,
      q: query,
      fields: "files(id, name)",
      pageSize: 1,
    });

    if (existing.data.files.length > 0) {
      const folder = existing.data.files[0];
      this.#logger.info(`Folder "${folderName}" already exists (id: ${folder.id})`);
      return folder;
    }

    this.#logger.info(`Creating folder "${folderName}" inside ${parentFolderId}`);

    const created = await drive.files.create({
      ...SD_FILE,
      requestBody: {
        name: folderName,
        mimeType: "application/vnd.google-apps.folder",
        parents: [parentFolderId],
      },
      fields: "id, name",
    });

    this.#logger.info(`Folder "${folderName}" created (id: ${created.data.id})`);
    return created.data;
  }

  /**
   * Moves a file or folder to a new parent folder by updating its parents.
   * Returns the updated file metadata.
   */
  async moveFolder(fileId, destinationFolderId) {
    const drive = await this.#getDriveClient();

    this.#logger.info(`Moving ${fileId} → folder ${destinationFolderId}`);

    const current = await drive.files.get({
      ...SD_FILE,
      fileId,
      fields: "id, name, parents",
    });

    const previousParents = current.data.parents?.join(",") || "";

    const updated = await drive.files.update({
      ...SD_FILE,
      fileId,
      addParents: destinationFolderId,
      removeParents: previousParents,
      fields: "id, name, parents",
    });

    this.#logger.info(`Moved "${updated.data.name}" (id: ${fileId}) → ${destinationFolderId}`);
    return updated.data;
  }

  /**
   * Upload a binary buffer as a new file inside parentFolderId.
   * @param {{ parentFolderId: string, name: string, buffer: Buffer, mimeType?: string }} opts
   * @returns {Promise<{ id: string, name: string, mimeType?: string, size?: string }>}
   */
  async uploadFileBuffer({ parentFolderId, name, buffer, mimeType }) {
    const drive = await this.#getDriveClient();
    const { Readable } = await import("stream");

    this.#logger.info(`Uploading file "${name}" to folder ${parentFolderId} (${buffer.length} bytes)`);

    const body = Readable.from(buffer);
    const response = await drive.files.create({
      ...SD_FILE,
      requestBody: {
        name,
        parents: [parentFolderId],
      },
      media: {
        mimeType: mimeType || "application/octet-stream",
        body,
      },
      fields: "id, name, mimeType, size",
    });

    const data = response.data;
    this.#logger.info(`Uploaded "${data.name}" (id: ${data.id})`);
    return data;
  }

  /**
   * Binary body + MIME for streaming to clients (e.g. <img src="/api/drive/files/:id/content">).
   * @param {string} fileId
   * @param {{ thumbnail?: boolean }} opts — if true, uses Drive thumbnailLink when available (lighter for grids)
   * @returns {Promise<{ buffer: Buffer, mimeType: string }>}
   */
  async getFileBinary(fileId, { thumbnail = false } = {}) {
    const drive = await this.#getDriveClient();

    if (thumbnail) {
      const { data } = await drive.files.get({
        fileId,
        fields: "mimeType, thumbnailLink",
        ...SD_FILE,
      });
      if (data.thumbnailLink) {
        try {
          const auth = await this.#authService.getDriveAuth();
          const client = await auth.getClient();
          const { token } = await client.getAccessToken();
          if (token) {
            const joiner = data.thumbnailLink.includes("?") ? "&" : "?";
            const url = `${data.thumbnailLink}${joiner}access_token=${encodeURIComponent(token)}`;
            const r = await fetch(url, { redirect: "follow" });
            if (r.ok) {
              const buffer = Buffer.from(await r.arrayBuffer());
              const mimeType = r.headers.get("content-type") || "image/jpeg";
              return { buffer, mimeType };
            }
          }
        } catch (err) {
          this.#logger.warn(`Thumbnail fetch failed for ${fileId}, falling back to full file`, {
            message: err.message,
          });
        }
      }
    }

    const meta = await this.getFileMetadata(fileId);
    const buffer = await this.downloadFile(fileId);
    return {
      buffer,
      mimeType: meta.mimeType || "application/octet-stream",
    };
  }
}
