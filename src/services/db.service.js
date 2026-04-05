import { createLogger } from "../utils/logger.js";
import { ALL_STATUSES, IMAGE_STATUSES } from "../queues/media-status.constants.js";
import {
  IMAGE_PROCESS_QUEUE_TABLE,
  VIDEO_PROCESS_QUEUE_TABLE,
} from "../queues/index.js";

const DEFAULT_STATUS = "pending";

export class DbService {
  #pool;
  #logger;

  constructor(pool) {
    this.#pool = pool;
    this.#logger = createLogger("DbService");
  }

  /**
   * Insert a new media asset record or update the existing one (matched by file_id).
   * On duplicate, `status` is not updated (workflow preserved).
   */
  async upsertMediaAsset(data) {
    const {
      folder_name,
      folder_id,
      pet_id,
      file_id,
      file_name,
      media_type,
      mime_type,
      drive_path,
      file_size,
      gemini_response = null,
      ranking = null,
      status = DEFAULT_STATUS,
      pet_media_collection_id = null,
    } = data;

    const geminiJson =
      gemini_response != null
        ? typeof gemini_response === "string"
          ? gemini_response
          : JSON.stringify(gemini_response)
        : null;

    const sql = `
      INSERT INTO drive_media_assets
        (folder_name, folder_id, pet_id, file_id, file_name,
         media_type, mime_type, drive_path, file_size, gemini_response, ranking, status,
         image_generate_status, pet_media_collection_id)
      VALUES
        (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
      ON DUPLICATE KEY UPDATE
        folder_name              = VALUES(folder_name),
        folder_id                = VALUES(folder_id),
        pet_id                   = VALUES(pet_id),
        file_name                = VALUES(file_name),
        media_type               = VALUES(media_type),
        mime_type                = VALUES(mime_type),
        drive_path               = VALUES(drive_path),
        file_size                = VALUES(file_size),
        gemini_response          = VALUES(gemini_response),
        ranking                  = VALUES(ranking),
        pet_media_collection_id  = COALESCE(VALUES(pet_media_collection_id), pet_media_collection_id),
        updated_at               = CURRENT_TIMESTAMP
    `;

    const values = [
      folder_name,
      folder_id,
      pet_id ?? null,
      file_id,
      file_name,
      media_type,
      mime_type ?? null,
      drive_path ?? null,
      file_size ? Number(file_size) : null,
      geminiJson,
      ranking ?? null,
      status,
      pet_media_collection_id,
    ];

    this.#logger.debug(`Upserting media asset: ${file_name} (${file_id})`);
    await this.#pool.query(sql, values);

    const [rows] = await this.#pool.query(
      `SELECT * FROM drive_media_assets WHERE file_id = ? LIMIT 1`,
      [file_id]
    );
    return rows[0];
  }

  /**
   * Retrieve all assets, with optional filters.
   * @param {{ petId?: string, folderId?: string, limit?: number, offset?: number }} opts
   */
  async getAssets({ petId, folderId, limit = 100, offset = 0 } = {}) {
    const conditions = [];
    const values = [];

    if (petId) {
      conditions.push(`pet_id = ?`);
      values.push(petId);
    }
    if (folderId) {
      conditions.push(`folder_id = ?`);
      values.push(folderId);
    }

    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    values.push(limit, offset);

    const sql = `
      SELECT * FROM drive_media_assets
      ${where}
      ORDER BY folder_name, file_name
      LIMIT ? OFFSET ?
    `;

    const [rows] = await this.#pool.query(sql, values);
    return rows;
  }

  /**
   * Count total assets matching the same optional filters.
   */
  async countAssets({ petId, folderId } = {}) {
    const conditions = [];
    const values = [];

    if (petId) {
      conditions.push(`pet_id = ?`);
      values.push(petId);
    }
    if (folderId) {
      conditions.push(`folder_id = ?`);
      values.push(folderId);
    }

    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const sql = `SELECT COUNT(*) AS cnt FROM drive_media_assets ${where}`;
    const [rows] = await this.#pool.query(sql, values);
    return Number(rows[0].cnt);
  }

  /**
   * Pending assets: ordered by file size (smallest first; unknown size last), then created_at, id.
   * @param {{ limit?: number }} opts
   */
  async getPendingAssetsOrdered({ limit } = {}) {
    const lim =
      limit && Number.isFinite(limit) ? Math.min(Math.max(1, limit), 10_000) : null;
    const orderBy = `ORDER BY (file_size IS NULL) ASC, file_size ASC, created_at ASC, id ASC`;
    const sql = lim
      ? `SELECT * FROM drive_media_assets
         WHERE status = ?
         ${orderBy}
         LIMIT ?`
      : `SELECT * FROM drive_media_assets
         WHERE status = ?
         ${orderBy}`;
    const params = lim ? [DEFAULT_STATUS, lim] : [DEFAULT_STATUS];
    const [rows] = await this.#pool.query(sql, params);
    return rows;
  }

  /**
   * Atomically: set asset status (only if still pending) and insert into image_process_queue.
   * @param {object} row — drive_media_assets row
   */
  async tryMovePendingToImageQueue(row, nextStatus) {
    return this.#tryMovePendingToProcessQueue("image", row, nextStatus);
  }

  /**
   * Atomically: set asset status (only if still pending) and insert into video_process_queue.
   */
  async tryMovePendingToVideoQueue(row, nextStatus) {
    return this.#tryMovePendingToProcessQueue("video", row, nextStatus);
  }

  async #tryMovePendingToProcessQueue(kind, row, nextStatus) {
    const conn = await this.#pool.getConnection();
    try {
      await conn.beginTransaction();
      const [u] = await conn.query(
        `UPDATE drive_media_assets
         SET status = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = ?`,
        [nextStatus, row.id, DEFAULT_STATUS]
      );
      if (u.affectedRows === 0) {
        await conn.rollback();
        return { ok: false, reason: "not_pending" };
      }

      const vals = [
        row.id,
        row.file_id,
        row.file_name,
        row.pet_id ?? null,
        row.folder_id,
        row.folder_name,
        row.mime_type ?? null,
        row.drive_path ?? null,
        row.file_size != null ? Number(row.file_size) : null,
      ];

      if (kind === "image") {
        await conn.query(
          `INSERT INTO ${IMAGE_PROCESS_QUEUE_TABLE}
            (drive_media_asset_id, file_id, file_name, pet_id, folder_id, folder_name,
             mime_type, drive_path, file_size, row_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
          vals
        );
      } else {
        await conn.query(
          `INSERT INTO ${VIDEO_PROCESS_QUEUE_TABLE}
            (drive_media_asset_id, file_id, file_name, pet_id, folder_id, folder_name,
             mime_type, drive_path, file_size, row_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
          vals
        );
      }

      await conn.commit();
      return { ok: true };
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  /** Rows in image queue, ordered by file size (smallest first) then id. */
  async listImageProcessQueue() {
    const [rows] = await this.#pool.query(
      `SELECT * FROM ${IMAGE_PROCESS_QUEUE_TABLE}
       ORDER BY (file_size IS NULL) ASC, file_size ASC, id ASC`
    );
    return rows;
  }

  /** Rows in video queue (FIFO-friendly: created_at, then id). */
  async listVideoProcessQueue() {
    const [rows] = await this.#pool.query(
      `SELECT * FROM ${VIDEO_PROCESS_QUEUE_TABLE}
       ORDER BY created_at ASC, id ASC`
    );
    return rows;
  }

  /**
   * FIFO claim: oldest pending row → row_status `queued` (MySQL 8+ SKIP LOCKED).
   * Ordered by created_at ASC, id ASC.
   * @returns {Promise<object|null>} queue row or null
   */
  async claimNextVideoQueueRow() {
    const conn = await this.#pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query(
        `SELECT * FROM ${VIDEO_PROCESS_QUEUE_TABLE}
         WHERE row_status = 'pending'
         ORDER BY created_at ASC, id ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED`
      );
      const row = rows[0];
      if (!row) {
        await conn.commit();
        return null;
      }
      const [u] = await conn.query(
        `UPDATE ${VIDEO_PROCESS_QUEUE_TABLE}
         SET row_status = 'queued'
         WHERE id = ? AND row_status = 'pending'`,
        [row.id]
      );
      if (u.affectedRows === 0) {
        await conn.rollback();
        return null;
      }
      await conn.commit();
      const [out] = await this.#pool.query(
        `SELECT * FROM ${VIDEO_PROCESS_QUEUE_TABLE} WHERE id = ? LIMIT 1`,
        [row.id]
      );
      return out[0] ?? null;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async completeVideoQueueRow(queueRowId) {
    await this.#pool.query(
      `UPDATE ${VIDEO_PROCESS_QUEUE_TABLE}
       SET row_status = 'completed'
       WHERE id = ?`,
      [queueRowId]
    );
  }

  async failVideoQueueRow(queueRowId) {
    await this.#pool.query(
      `UPDATE ${VIDEO_PROCESS_QUEUE_TABLE}
       SET row_status = 'failed'
       WHERE id = ?`,
      [queueRowId]
    );
  }

  /**
   * FIFO claim: oldest pending row → row_status `processing` (MySQL 8+ SKIP LOCKED).
   * @returns {Promise<object|null>} queue row or null
   */
  async claimNextImageQueueRow() {
    const conn = await this.#pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query(
        `SELECT * FROM ${IMAGE_PROCESS_QUEUE_TABLE}
         WHERE row_status = 'pending'
         ORDER BY id ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED`
      );
      const row = rows[0];
      if (!row) {
        await conn.commit();
        return null;
      }
      const [u] = await conn.query(
        `UPDATE ${IMAGE_PROCESS_QUEUE_TABLE}
         SET row_status = 'processing'
         WHERE id = ? AND row_status = 'pending'`,
        [row.id]
      );
      if (u.affectedRows === 0) {
        await conn.rollback();
        return null;
      }
      await conn.commit();
      const [out] = await this.#pool.query(
        `SELECT * FROM ${IMAGE_PROCESS_QUEUE_TABLE} WHERE id = ? LIMIT 1`,
        [row.id]
      );
      return out[0] ?? null;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async completeImageQueueRow(queueRowId) {
    await this.#pool.query(
      `UPDATE ${IMAGE_PROCESS_QUEUE_TABLE}
       SET row_status = 'completed'
       WHERE id = ?`,
      [queueRowId]
    );
  }

  async failImageQueueRow(queueRowId) {
    await this.#pool.query(
      `UPDATE ${IMAGE_PROCESS_QUEUE_TABLE}
       SET row_status = 'failed'
       WHERE id = ?`,
      [queueRowId]
    );
  }

  /**
   * Persist Gemini output on the asset; optional ranking; set workflow status (e.g. quality-check-completed).
   */
  async updateAssetGeminiResponse(driveMediaAssetId, geminiResponse, ranking, assetStatus) {
    const jsonStr =
      geminiResponse != null
        ? typeof geminiResponse === "string"
          ? geminiResponse
          : JSON.stringify(geminiResponse)
        : null;
    await this.#pool.query(
      `UPDATE drive_media_assets
       SET gemini_response = ?,
           ranking = COALESCE(?, ranking),
           status = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [jsonStr, ranking ?? null, assetStatus, driveMediaAssetId]
    );
  }

  async updateAssetStatusById(id, status) {
    const [res] = await this.#pool.query(
      `UPDATE drive_media_assets
       SET status = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [status, id]
    );
    if (res.affectedRows === 0) return null;
    const [rows] = await this.#pool.query(
      `SELECT * FROM drive_media_assets WHERE id = ? LIMIT 1`,
      [id]
    );
    return rows[0] ?? null;
  }

  async updateAssetStatusByFileId(fileId, status) {
    const [res] = await this.#pool.query(
      `UPDATE drive_media_assets
       SET status = ?, updated_at = CURRENT_TIMESTAMP
       WHERE file_id = ?`,
      [status, fileId]
    );
    if (res.affectedRows === 0) return null;
    const [rows] = await this.#pool.query(
      `SELECT * FROM drive_media_assets WHERE file_id = ? LIMIT 1`,
      [fileId]
    );
    return rows[0] ?? null;
  }

  /** @param {{ id?: number, file_id?: string, status: string }} params */
  async updateAssetStatus(params) {
    const { id, file_id: fileId, status } = params;
    if (!status || !ALL_STATUSES.has(status)) {
      return { error: `Invalid status. Must be one of: ${[...ALL_STATUSES].join(", ")}` };
    }
    if (id != null) {
      const row = await this.updateAssetStatusById(Number(id), status);
      return row ? { row } : { error: "No row found for id" };
    }
    if (fileId) {
      const row = await this.updateAssetStatusByFileId(fileId, status);
      return row ? { row } : { error: "No row found for file_id" };
    }
    return { error: "Provide id or file_id" };
  }

  /**
   * Progress for a puppy / pet: all rows + per-status counts.
   * @param {string} petId
   */
  async getPetMediaProgress(petId) {
    const rows = await this.getAssets({ petId, limit: 10_000, offset: 0 });
    const byStatus = {};
    for (const row of rows) {
      const s = row.status || DEFAULT_STATUS;
      byStatus[s] = (byStatus[s] || 0) + 1;
    }
    const images = rows.filter((r) => r.media_type === "image");
    const videos = rows.filter((r) => r.media_type === "video");
    return {
      petId,
      total: rows.length,
      imageCount: images.length,
      videoCount: videos.length,
      byStatus,
      files: rows.map((r) => ({
        id: r.id,
        file_id: r.file_id,
        file_name: r.file_name,
        media_type: r.media_type,
        mime_type: r.mime_type,
        status: r.status || DEFAULT_STATUS,
        image_generate_status: r.image_generate_status ?? null,
        pet_media_collection_id: r.pet_media_collection_id ?? null,
        drive_path: r.drive_path,
        created_at: r.created_at,
        updated_at: r.updated_at,
      })),
    };
  }

  /**
   * JPEG assets that passed quality check, meet ranking threshold, and have not completed image generation.
   * Ranking may be stored 0–100, 0–10, or 0–1; threshold compares accordingly.
   */
  async listAssetsForImageGeneration({ rankingThreshold, petId, limit } = {}) {
    const thr =
      rankingThreshold != null && Number.isFinite(Number(rankingThreshold))
        ? Number(rankingThreshold)
        : 85;
    const lim =
      limit != null && Number.isFinite(Number(limit))
        ? Math.min(Math.max(1, Number(limit)), 500)
        : 500;

    const conditions = [
      `status = ?`,
      `mime_type = ?`,
      `ranking IS NOT NULL`,
      `(
        ranking >= ?
        OR (ranking > 0 AND ranking <= 10 AND (ranking * 10) >= ?)
        OR (ranking > 0 AND ranking < 1 AND (ranking * 100) >= ?)
      )`,
      `(image_generate_status IS NULL OR image_generate_status = '')`,
    ];
    const values = [IMAGE_STATUSES.QUALITY_CHECK_COMPLETED, "image/jpeg", thr, thr, thr];

    if (petId) {
      conditions.push(`pet_id = ?`);
      values.push(petId);
    }

    const where = conditions.join(" AND ");
    values.push(lim);

    const sql = `
      SELECT * FROM drive_media_assets
      WHERE ${where}
      ORDER BY pet_id IS NULL, pet_id ASC, ranking DESC, id ASC
      LIMIT ?
    `;
    const [rows] = await this.#pool.query(sql, values);
    return rows;
  }

  /**
   * @param {object} data
   */
  async insertGeneratedImage(data) {
    const {
      pet_id,
      generated_drive_file_id,
      generated_file_name,
      drive_path,
      mime_type,
      status,
      error_message,
      variation_index,
      pet_media_collection_id = null,
      source_assets_json = null,
    } = data;

    const srcJson =
      source_assets_json != null
        ? typeof source_assets_json === "string"
          ? source_assets_json
          : JSON.stringify(source_assets_json)
        : null;

    const [res] = await this.#pool.query(
      `INSERT INTO generated_images
        (pet_id, generated_drive_file_id,
         generated_file_name, drive_path, mime_type, status, error_message, variation_index,
         pet_media_collection_id, source_assets_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        pet_id ?? null,
        generated_drive_file_id ?? null,
        generated_file_name,
        drive_path ?? null,
        mime_type ?? null,
        status,
        error_message ?? null,
        variation_index ?? null,
        pet_media_collection_id,
        srcJson,
      ]
    );
    const id = res.insertId;
    const [rows] = await this.#pool.query(
      `SELECT * FROM generated_images WHERE id = ? LIMIT 1`,
      [id]
    );
    return rows[0];
  }

  /**
   * Persist a muted-video pipeline outcome (Videos-muted upload).
   * @param {object} data
   */
  async insertGeneratedVideo(data) {
    const {
      pet_id,
      source_drive_media_asset_id = null,
      source_file_id = null,
      source_drive_path,
      generated_drive_file_id,
      generated_drive_media_asset_id,
      generated_file_name,
      drive_path,
      mime_type,
      file_size,
      status,
      error_message,
      pet_media_collection_id = null,
      source_assets_json = null,
    } = data;

    const srcJson =
      source_assets_json != null
        ? typeof source_assets_json === "string"
          ? source_assets_json
          : JSON.stringify(source_assets_json)
        : null;

    const [res] = await this.#pool.query(
      `INSERT INTO generated_videos
        (pet_id, source_drive_media_asset_id, source_file_id, source_drive_path,
         generated_drive_file_id, generated_drive_media_asset_id, generated_file_name,
         drive_path, mime_type, file_size, status, error_message,
         pet_media_collection_id, source_assets_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        pet_id ?? null,
        source_drive_media_asset_id,
        source_file_id,
        source_drive_path ?? null,
        generated_drive_file_id ?? null,
        generated_drive_media_asset_id ?? null,
        generated_file_name,
        drive_path ?? null,
        mime_type ?? null,
        file_size != null ? Number(file_size) : null,
        status,
        error_message ?? null,
        pet_media_collection_id,
        srcJson,
      ]
    );
    const id = res.insertId;
    const [rows] = await this.#pool.query(
      `SELECT * FROM generated_videos WHERE id = ? LIMIT 1`,
      [id]
    );
    return rows[0];
  }

  // ═══════════════════════════════════════════════════════════════════════════
  //  pet_media_collection
  // ═══════════════════════════════════════════════════════════════════════════

  async createPetMediaCollection(petId, notes = null) {
    const [res] = await this.#pool.query(
      `INSERT INTO pet_media_collection (pet_id, status, notes) VALUES (?, 'pending', ?)`,
      [petId, notes]
    );
    const id = res.insertId;
    const [rows] = await this.#pool.query(
      `SELECT * FROM pet_media_collection WHERE id = ? LIMIT 1`,
      [id]
    );
    return rows[0];
  }

  /**
   * Returns the most recent pending collection for a pet, or creates one.
   */
  async findOrCreatePetMediaCollection(petId, notes = null) {
    const [existing] = await this.#pool.query(
      `SELECT * FROM pet_media_collection
       WHERE pet_id = ? AND status = 'pending'
       ORDER BY created_at DESC
       LIMIT 1`,
      [petId]
    );
    if (existing[0]) return existing[0];
    return this.createPetMediaCollection(petId, notes);
  }

  async getPetMediaCollection(id) {
    const [rows] = await this.#pool.query(
      `SELECT * FROM pet_media_collection WHERE id = ? LIMIT 1`,
      [id]
    );
    return rows[0] ?? null;
  }

  async getPetMediaCollectionsByPetId(petId) {
    const [rows] = await this.#pool.query(
      `SELECT * FROM pet_media_collection WHERE pet_id = ? ORDER BY created_at DESC`,
      [petId]
    );
    return rows;
  }

  async updatePetMediaCollectionStatus(id, status, notes) {
    await this.#pool.query(
      `UPDATE pet_media_collection
       SET status = ?, notes = COALESCE(?, notes), updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [status, notes ?? null, id]
    );
    return this.getPetMediaCollection(id);
  }

  /** Whitelisted columns for PATCH body (avoids arbitrary SQL). */
  static #PMC_PATCHABLE = new Set([
    "status",
    "notes",
    "video_process_status",
    "image_process_status",
    "image_generation_status",
    "image_upload_status",
    "video_upload_status",
  ]);

  /**
   * Partial update of pet_media_collection. Only keys in the whitelist are applied.
   * @param {number} id — DB primary key
   * @param {Record<string, unknown>} payload — from request body (e.g. image_upload_status, video_upload_status)
   * @returns {Promise<{ row?: object, error?: string }>}
   */
  async updatePetMediaCollectionFields(id, payload) {
    const numId = Number(id);
    if (!Number.isFinite(numId) || numId <= 0) {
      return { error: "Invalid collection id" };
    }

    const existing = await this.getPetMediaCollection(numId);
    if (!existing) {
      return { error: "Collection not found" };
    }

    const entries = Object.entries(payload ?? {}).filter(
      ([k, v]) => DbService.#PMC_PATCHABLE.has(k) && v !== undefined
    );
    if (entries.length === 0) {
      return { error: "No valid fields to update. Allowed: " + [...DbService.#PMC_PATCHABLE].join(", ") };
    }

    const columns = entries.map(([k]) => k);
    const sets = columns.map((c) => `\`${c}\` = ?`).join(", ");
    const values = entries.map(([, v]) => v);
    values.push(numId);

    await this.#pool.query(
      `UPDATE pet_media_collection SET ${sets}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      values
    );
    return { row: await this.getPetMediaCollection(numId) };
  }

  /**
   * Look up the pet_media_collection_id for a given drive_media_assets row.
   */
  async getCollectionIdForAsset(driveMediaAssetId) {
    const [rows] = await this.#pool.query(
      `SELECT pet_media_collection_id FROM drive_media_assets WHERE id = ? LIMIT 1`,
      [driveMediaAssetId]
    );
    return rows[0]?.pet_media_collection_id ?? null;
  }

  async updateCollectionVideoProcessStatus(collectionId, status) {
    if (!collectionId) return;
    await this.#pool.query(
      `UPDATE pet_media_collection
       SET video_process_status = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [status, collectionId]
    );
  }

  async updateCollectionImageProcessStatus(collectionId, status) {
    if (!collectionId) return;
    await this.#pool.query(
      `UPDATE pet_media_collection
       SET image_process_status = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [status, collectionId]
    );
  }

  async updateCollectionImageGenerationStatus(collectionId, status) {
    if (!collectionId) return;
    await this.#pool.query(
      `UPDATE pet_media_collection
       SET image_generation_status = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [status, collectionId]
    );
  }

  /**
   * Resolves the aggregate video_process_status for a collection after a single video finishes.
   * Returns 'completed' | 'failed' | 'queued' (still in progress).
   */
  async resolveCollectionVideoStatus(collectionId) {
    if (!collectionId) return null;
    const [rows] = await this.#pool.query(
      `SELECT
         SUM(media_type = 'video' AND status NOT IN ('preprocessing-completed','preprocessing-failed')) AS remaining,
         SUM(media_type = 'video' AND status = 'preprocessing-failed') AS failed
       FROM drive_media_assets
       WHERE pet_media_collection_id = ?`,
      [collectionId]
    );
    const r = rows[0];
    if (Number(r?.remaining) === 0) {
      const st = Number(r?.failed) > 0 ? "failed" : "completed";
      await this.updateCollectionVideoProcessStatus(collectionId, st);
      return st;
    }
    return "queued";
  }

  /**
   * Resolves the aggregate image_process_status for a collection after an image quality check finishes.
   */
  async resolveCollectionImageProcessStatus(collectionId) {
    if (!collectionId) return null;
    const [rows] = await this.#pool.query(
      `SELECT
         SUM(media_type = 'image' AND status NOT IN ('quality-check-completed','quality-check-failed')) AS remaining,
         SUM(media_type = 'image' AND status = 'quality-check-failed') AS failed
       FROM drive_media_assets
       WHERE pet_media_collection_id = ?`,
      [collectionId]
    );
    const r = rows[0];
    if (Number(r?.remaining) === 0) {
      const st = Number(r?.failed) > 0 ? "failed" : "completed";
      await this.updateCollectionImageProcessStatus(collectionId, st);
      return st;
    }
    return "queued";
  }

  /**
   * Find the pet_media_collection for a pet that is eligible for image generation.
   */
  async getCollectionForPetImageGeneration(petId) {
    const [rows] = await this.#pool.query(
      `SELECT * FROM pet_media_collection
       WHERE pet_id = ? AND image_generation_status = 'pending'
       ORDER BY created_at DESC LIMIT 1`,
      [petId]
    );
    return rows[0] ?? null;
  }

  /**
   * All drive_media_assets belonging to a given collection.
   */
  async getAssetsByCollectionId(collectionId) {
    const [rows] = await this.#pool.query(
      `SELECT * FROM drive_media_assets
       WHERE pet_media_collection_id = ?
       ORDER BY id ASC`,
      [collectionId]
    );
    return rows;
  }

  /**
   * All completed collections (status = 'media_processing_completed') with nested
   * drive_media_assets, generated_images, and generated_videos for each.
   */
  async getCompletedCollectionsWithDetails() {
    const [collections] = await this.#pool.query(
      `SELECT * FROM pet_media_collection
       WHERE video_process_status = 'completed' 
       AND image_generation_status = 'completed'
       ORDER BY created_at DESC`
    );

    const results = [];
    for (const col of collections) {
      const [assets] = await this.#pool.query(
        `SELECT id, folder_name, folder_id, pet_id, media_type, mime_type,
                status, image_generate_status, drive_path, file_size, file_id,
                created_at, updated_at
         FROM drive_media_assets
         WHERE pet_media_collection_id = ?
         ORDER BY id ASC`,
        [col.id]
      );
      const [images] = await this.#pool.query(
        `SELECT id, generated_drive_file_id, generated_file_name, drive_path,
                mime_type, status, variation_index, source_assets_json,
                pet_media_collection_id, created_at
         FROM generated_images
         WHERE pet_media_collection_id = ?
         ORDER BY id ASC`,
        [col.id]
      );
      const [videos] = await this.#pool.query(
        `SELECT id, source_drive_media_asset_id, source_file_id,
                source_drive_path, generated_drive_file_id,
                generated_file_name, drive_path, mime_type, file_size,
                status, source_assets_json, pet_media_collection_id, created_at
         FROM generated_videos
         WHERE pet_media_collection_id = ?
         ORDER BY id ASC`,
        [col.id]
      );

      results.push({
        id: col.id,
        pet_id: col.pet_id,
        status: col.status,
        video_process_status: col.video_process_status,
        image_process_status: col.image_process_status,
        image_generation_status: col.image_generation_status,
        notes: col.notes,
        created_at: col.created_at,
        updated_at: col.updated_at,
        drive_media_assets: assets,
        generated_images: images,
        generated_videos: videos,
      });
    }
    return results;
  }

  /**
   * Single collection for a given pet_id (most recent) with nested details.
   */
  async getCollectionDetailsByPetId(petId) {
    const [cols] = await this.#pool.query(
      `SELECT * FROM pet_media_collection
       WHERE pet_id = ?
       ORDER BY created_at DESC
       LIMIT 1`,
      [petId]
    );
    const col = cols[0];
    if (!col) return null;

    const [assets] = await this.#pool.query(
      `SELECT id, folder_name, folder_id, pet_id, media_type, mime_type,
              status, image_generate_status, drive_path, file_size, file_id,
              created_at, updated_at
       FROM drive_media_assets
       WHERE pet_media_collection_id = ?
       ORDER BY id ASC`,
      [col.id]
    );
    const [images] = await this.#pool.query(
      `SELECT id, generated_drive_file_id, generated_file_name, drive_path,
              mime_type, status, variation_index, source_assets_json,
              pet_media_collection_id, created_at
       FROM generated_images
       WHERE pet_media_collection_id = ?
       ORDER BY id ASC`,
      [col.id]
    );
    const [videos] = await this.#pool.query(
      `SELECT id, source_drive_media_asset_id, source_file_id,
              source_drive_path, generated_drive_file_id,
              generated_file_name, drive_path, mime_type, file_size,
              status, source_assets_json, pet_media_collection_id, created_at
       FROM generated_videos
       WHERE pet_media_collection_id = ?
       ORDER BY id ASC`,
      [col.id]
    );

    return {
      id: col.id,
      pet_id: col.pet_id,
      status: col.status,
      video_process_status: col.video_process_status,
      image_process_status: col.image_process_status,
      image_generation_status: col.image_generation_status,
      notes: col.notes,
      created_at: col.created_at,
      updated_at: col.updated_at,
      drive_media_assets: assets,
      generated_images: images,
      generated_videos: videos,
    };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  //  Pet-scoped helpers (used by media-pipeline-orchestrator)
  // ═══════════════════════════════════════════════════════════════════════════

  async getPendingAssetsOrderedForPet({ petId, limit } = {}) {
    if (!petId) return [];
    const lim =
      limit && Number.isFinite(limit) ? Math.min(Math.max(1, limit), 10_000) : null;
    const orderBy = `ORDER BY (file_size IS NULL) ASC, file_size ASC, created_at ASC, id ASC`;
    const sql = lim
      ? `SELECT * FROM drive_media_assets
         WHERE status = ? AND pet_id = ?
         ${orderBy}
         LIMIT ?`
      : `SELECT * FROM drive_media_assets
         WHERE status = ? AND pet_id = ?
         ${orderBy}`;
    const params = lim ? [DEFAULT_STATUS, petId, lim] : [DEFAULT_STATUS, petId];
    const [rows] = await this.#pool.query(sql, params);
    return rows;
  }

  async claimNextVideoQueueRowForPet(petId) {
    if (petId == null || petId === "") return null;
    const conn = await this.#pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query(
        `SELECT * FROM ${VIDEO_PROCESS_QUEUE_TABLE}
         WHERE row_status = 'pending' AND pet_id = ?
         ORDER BY created_at ASC, id ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED`,
        [petId]
      );
      const row = rows[0];
      if (!row) { await conn.commit(); return null; }
      const [u] = await conn.query(
        `UPDATE ${VIDEO_PROCESS_QUEUE_TABLE}
         SET row_status = 'queued'
         WHERE id = ? AND row_status = 'pending'`,
        [row.id]
      );
      if (u.affectedRows === 0) { await conn.rollback(); return null; }
      await conn.commit();
      const [out] = await this.#pool.query(
        `SELECT * FROM ${VIDEO_PROCESS_QUEUE_TABLE} WHERE id = ? LIMIT 1`,
        [row.id]
      );
      return out[0] ?? null;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async claimNextImageQueueRowForPet(petId) {
    if (petId == null || petId === "") return null;
    const conn = await this.#pool.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query(
        `SELECT * FROM ${IMAGE_PROCESS_QUEUE_TABLE}
         WHERE row_status = 'pending' AND pet_id = ?
         ORDER BY id ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED`,
        [petId]
      );
      const row = rows[0];
      if (!row) { await conn.commit(); return null; }
      const [u] = await conn.query(
        `UPDATE ${IMAGE_PROCESS_QUEUE_TABLE}
         SET row_status = 'processing'
         WHERE id = ? AND row_status = 'pending'`,
        [row.id]
      );
      if (u.affectedRows === 0) { await conn.rollback(); return null; }
      await conn.commit();
      const [out] = await this.#pool.query(
        `SELECT * FROM ${IMAGE_PROCESS_QUEUE_TABLE} WHERE id = ? LIMIT 1`,
        [row.id]
      );
      return out[0] ?? null;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async updateAssetImageGenerateStatus(driveMediaAssetId, imageGenerateStatus) {
    await this.#pool.query(
      `UPDATE drive_media_assets
       SET image_generate_status = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [imageGenerateStatus, driveMediaAssetId]
    );
  }

  /**
   * Pet ids with any pending work (enqueue, queue processing, or eligible image generation).
   */
  async listPetIdsWithAutomationWork(rankingThreshold) {
    const thr =
      rankingThreshold != null && Number.isFinite(Number(rankingThreshold))
        ? Number(rankingThreshold)
        : 85;
    const [rows] = await this.#pool.query(
      `
      SELECT p.pet_id, MIN(o.first_id) AS sort_key
      FROM (
        SELECT DISTINCT pet_id FROM drive_media_assets
        WHERE pet_id IS NOT NULL AND pet_id != '' AND status = ?
        UNION
        SELECT DISTINCT pet_id FROM ${VIDEO_PROCESS_QUEUE_TABLE}
        WHERE pet_id IS NOT NULL AND pet_id != ''
          AND row_status NOT IN ('completed', 'failed')
        UNION
        SELECT DISTINCT pet_id FROM ${IMAGE_PROCESS_QUEUE_TABLE}
        WHERE pet_id IS NOT NULL AND pet_id != ''
          AND row_status NOT IN ('completed', 'failed')
        UNION
        SELECT DISTINCT d.pet_id FROM drive_media_assets d
        WHERE d.pet_id IS NOT NULL AND d.pet_id != ''
          AND d.media_type = 'image'
          AND d.status = ?
          AND d.mime_type = 'image/jpeg'
          AND d.ranking IS NOT NULL
          AND (
            d.ranking >= ?
            OR (d.ranking > 0 AND d.ranking <= 10 AND (d.ranking * 10) >= ?)
            OR (d.ranking > 0 AND d.ranking < 1 AND (d.ranking * 100) >= ?)
          )
          AND (d.image_generate_status IS NULL OR d.image_generate_status = '')
      ) AS p
      JOIN (
        SELECT pet_id, MIN(id) AS first_id
        FROM drive_media_assets
        WHERE pet_id IS NOT NULL AND pet_id != ''
        GROUP BY pet_id
      ) AS o ON o.pet_id = p.pet_id
      GROUP BY p.pet_id
      ORDER BY sort_key ASC, p.pet_id ASC
      `,
      [DEFAULT_STATUS, IMAGE_STATUSES.QUALITY_CHECK_COMPLETED, thr, thr, thr]
    );
    return rows.map((r) => r.pet_id);
  }

  async isPetReadyForImageGeneration(petId) {
    if (petId == null || petId === "") return false;
    const [rows] = await this.#pool.query(
      `
      SELECT
        NOT EXISTS (
          SELECT 1 FROM drive_media_assets d
          WHERE d.pet_id = ? AND d.media_type = 'video'
            AND d.status IN ('pending', 'preprocessing-queued')
        ) AS v_assets_ok,
        NOT EXISTS (
          SELECT 1 FROM drive_media_assets d
          WHERE d.pet_id = ? AND d.media_type = 'image'
            AND d.status IN ('pending', 'quality-check-queued')
        ) AS i_assets_ok,
        NOT EXISTS (
          SELECT 1 FROM ${VIDEO_PROCESS_QUEUE_TABLE} q
          WHERE q.pet_id = ? AND q.row_status NOT IN ('completed', 'failed')
        ) AS v_queue_ok,
        NOT EXISTS (
          SELECT 1 FROM ${IMAGE_PROCESS_QUEUE_TABLE} q
          WHERE q.pet_id = ? AND q.row_status NOT IN ('completed', 'failed')
        ) AS i_queue_ok
      `,
      [petId, petId, petId, petId]
    );
    const r = rows[0];
    return Boolean(r?.v_assets_ok && r?.i_assets_ok && r?.v_queue_ok && r?.i_queue_ok);
  }

  async countEligibleImagesForGeneration(petId, rankingThreshold) {
    const thr =
      rankingThreshold != null && Number.isFinite(Number(rankingThreshold))
        ? Number(rankingThreshold)
        : 85;
    const [rows] = await this.#pool.query(
      `SELECT COUNT(*) AS cnt FROM drive_media_assets
       WHERE pet_id = ?
         AND media_type = 'image'
         AND status = ?
         AND mime_type = 'image/jpeg'
         AND ranking IS NOT NULL
         AND (
           ranking >= ?
           OR (ranking > 0 AND ranking <= 10 AND (ranking * 10) >= ?)
           OR (ranking > 0 AND ranking < 1 AND (ranking * 100) >= ?)
         )
         AND (image_generate_status IS NULL OR image_generate_status = '')`,
      [petId, IMAGE_STATUSES.QUALITY_CHECK_COMPLETED, thr, thr, thr]
    );
    return Number(rows[0]?.cnt ?? 0);
  }
}
