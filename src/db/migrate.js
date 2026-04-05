import { createLogger } from "../utils/logger.js";

const logger = createLogger("Migrate");

const CREATE_DRIVE_MEDIA_ASSETS = `
  CREATE TABLE IF NOT EXISTS drive_media_assets (
    id              INT AUTO_INCREMENT PRIMARY KEY,
    folder_name     VARCHAR(512)   NOT NULL,
    folder_id       VARCHAR(512)   NOT NULL,
    pet_id          VARCHAR(255)   NULL,
    file_id         VARCHAR(512)   NOT NULL,
    file_name       VARCHAR(512)   NOT NULL,
    media_type      VARCHAR(32)    NOT NULL,
    mime_type       VARCHAR(255)   NULL,
    drive_path      TEXT           NULL,
    file_size       BIGINT         NULL,
    gemini_response JSON           NULL,
    ranking         DECIMAL(5,2)   NULL,
    status          VARCHAR(64)    NOT NULL DEFAULT 'pending',
    created_at      TIMESTAMP      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_drive_media_assets_file_id (file_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

export async function runMigrations(pool) {
  logger.info("Running database migrations (MySQL)…");

  await pool.query(CREATE_DRIVE_MEDIA_ASSETS);
  logger.info("Table drive_media_assets: OK");

  const [cols] = await pool.query(
    `SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'drive_media_assets'
       AND COLUMN_NAME = 'status'`
  );
  if (Number(cols[0]?.c) === 0) {
    await pool.query(
      `ALTER TABLE drive_media_assets
       ADD COLUMN status VARCHAR(64) NOT NULL DEFAULT 'pending'`
    );
    logger.info("Column drive_media_assets.status added (legacy table): OK");
  } else {
    logger.info("Column drive_media_assets.status: OK");
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS image_process_queue (
      id                   INT AUTO_INCREMENT PRIMARY KEY,
      drive_media_asset_id INT          NOT NULL,
      file_id              VARCHAR(512) NOT NULL,
      file_name            VARCHAR(512) NOT NULL,
      pet_id               VARCHAR(255) NULL,
      folder_id            VARCHAR(512) NOT NULL,
      folder_name          VARCHAR(512) NOT NULL,
      mime_type            VARCHAR(255) NULL,
      drive_path           TEXT         NULL,
      file_size            BIGINT       NULL,
      row_status           VARCHAR(32)  NOT NULL DEFAULT 'pending',
      created_at           TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uk_image_queue_dma (drive_media_asset_id),
      KEY idx_image_queue_size (file_size),
      KEY idx_image_queue_created (created_at),
      CONSTRAINT fk_image_queue_dma
        FOREIGN KEY (drive_media_asset_id) REFERENCES drive_media_assets (id)
        ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
  logger.info("Table image_process_queue: OK");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS video_process_queue (
      id                   INT AUTO_INCREMENT PRIMARY KEY,
      drive_media_asset_id INT          NOT NULL,
      file_id              VARCHAR(512) NOT NULL,
      file_name            VARCHAR(512) NOT NULL,
      pet_id               VARCHAR(255) NULL,
      folder_id            VARCHAR(512) NOT NULL,
      folder_name          VARCHAR(512) NOT NULL,
      mime_type            VARCHAR(255) NULL,
      drive_path           TEXT         NULL,
      file_size            BIGINT       NULL,
      row_status           VARCHAR(32)  NOT NULL DEFAULT 'pending',
      created_at           TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uk_video_queue_dma (drive_media_asset_id),
      KEY idx_video_queue_size (file_size),
      KEY idx_video_queue_created (created_at),
      CONSTRAINT fk_video_queue_dma
        FOREIGN KEY (drive_media_asset_id) REFERENCES drive_media_assets (id)
        ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
  logger.info("Table video_process_queue: OK");

  await pool.query(
    `UPDATE image_process_queue SET row_status = 'pending' WHERE row_status = 'waiting'`
  );
  await pool.query(
    `UPDATE video_process_queue SET row_status = 'pending' WHERE row_status = 'waiting'`
  );
  await pool.query(
    `ALTER TABLE image_process_queue MODIFY row_status VARCHAR(32) NOT NULL DEFAULT 'pending'`
  );
  await pool.query(
    `ALTER TABLE video_process_queue MODIFY row_status VARCHAR(32) NOT NULL DEFAULT 'pending'`
  );

  const [idxRows] = await pool.query(
    `SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'image_process_queue'
       AND INDEX_NAME = 'idx_image_queue_status_id'`
  );
  if (Number(idxRows[0]?.c) === 0) {
    await pool.query(
      `CREATE INDEX idx_image_queue_status_id ON image_process_queue (row_status, id)`
    );
    logger.info("Index idx_image_queue_status_id: OK");
  } else {
    logger.info("Index idx_image_queue_status_id: already exists");
  }

  const [vidxRows] = await pool.query(
    `SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'video_process_queue'
       AND INDEX_NAME = 'idx_video_queue_status_id'`
  );
  if (Number(vidxRows[0]?.c) === 0) {
    await pool.query(
      `CREATE INDEX idx_video_queue_status_id ON video_process_queue (row_status, created_at, id)`
    );
    logger.info("Index idx_video_queue_status_id: OK");
  } else {
    logger.info("Index idx_video_queue_status_id: already exists");
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS generated_images (
      id                         INT AUTO_INCREMENT PRIMARY KEY,
      pet_id                     VARCHAR(255)   NULL,
      generated_drive_file_id    VARCHAR(512)   NULL,
      generated_file_name        VARCHAR(512)   NOT NULL,
      drive_path                 TEXT           NULL,
      mime_type                  VARCHAR(255)   NULL,
      status                     VARCHAR(64)    NOT NULL DEFAULT 'pending',
      error_message              TEXT           NULL,
      variation_index            INT            NULL,
      created_at                 TIMESTAMP      NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at                 TIMESTAMP      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_generated_images_pet (pet_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
  logger.info("Table generated_images: OK");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS generated_videos (
      id                              INT AUTO_INCREMENT PRIMARY KEY,
      pet_id                          VARCHAR(255)   NULL,
      source_drive_media_asset_id     INT            NOT NULL,
      source_file_id                  VARCHAR(512)   NOT NULL,
      source_drive_path               TEXT           NULL,
      generated_drive_file_id         VARCHAR(512)   NULL,
      generated_drive_media_asset_id  INT            NULL,
      generated_file_name             VARCHAR(512)   NOT NULL,
      drive_path                      TEXT           NULL,
      mime_type                       VARCHAR(255)   NULL,
      file_size                       BIGINT         NULL,
      status                          VARCHAR(64)    NOT NULL DEFAULT 'pending',
      error_message                   TEXT           NULL,
      created_at                      TIMESTAMP      NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at                      TIMESTAMP      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_generated_videos_pet (pet_id),
      KEY idx_generated_videos_source (source_drive_media_asset_id),
      KEY idx_generated_videos_new_asset (generated_drive_media_asset_id),
      CONSTRAINT fk_generated_videos_source_dma
        FOREIGN KEY (source_drive_media_asset_id) REFERENCES drive_media_assets (id)
        ON DELETE CASCADE,
      CONSTRAINT fk_generated_videos_new_dma
        FOREIGN KEY (generated_drive_media_asset_id) REFERENCES drive_media_assets (id)
        ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
  logger.info("Table generated_videos: OK");

  // ── image_generate_status column on drive_media_assets ─────────────────────
  const [igsCol] = await pool.query(
    `SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'drive_media_assets'
       AND COLUMN_NAME = 'image_generate_status'`
  );
  if (Number(igsCol[0]?.c) === 0) {
    await pool.query(
      `ALTER TABLE drive_media_assets
       ADD COLUMN image_generate_status VARCHAR(64) NULL,
       ADD KEY idx_drive_media_image_gen (pet_id, image_generate_status)`
    );
    logger.info("Column drive_media_assets.image_generate_status: OK");
  } else {
    logger.info("Column drive_media_assets.image_generate_status: already exists");
  }

  // ── pet_media_collection ──────────────────────────────────────────────────
  await pool.query(`
    CREATE TABLE IF NOT EXISTS pet_media_collection (
      id          INT AUTO_INCREMENT PRIMARY KEY,
      pet_id      VARCHAR(255)   NOT NULL,
      status      VARCHAR(64)    NOT NULL DEFAULT 'pending',
      notes       TEXT           NULL,
      created_at  TIMESTAMP      NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at  TIMESTAMP      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_pmc_pet_id (pet_id),
      KEY idx_pmc_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
  logger.info("Table pet_media_collection: OK");

  // ── FK column on drive_media_assets → pet_media_collection ────────────────
  const [pmcCol] = await pool.query(
    `SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'drive_media_assets'
       AND COLUMN_NAME = 'pet_media_collection_id'`
  );
  if (Number(pmcCol[0]?.c) === 0) {
    await pool.query(
      `ALTER TABLE drive_media_assets
       ADD COLUMN pet_media_collection_id INT NULL,
       ADD KEY idx_dma_pmc (pet_media_collection_id),
       ADD CONSTRAINT fk_dma_pmc
         FOREIGN KEY (pet_media_collection_id) REFERENCES pet_media_collection (id)
         ON DELETE SET NULL`
    );
    logger.info("Column drive_media_assets.pet_media_collection_id: OK");
  } else {
    logger.info("Column drive_media_assets.pet_media_collection_id: already exists");
  }

  // ── pet_media_collection: per-pipeline status columns ─────────────────────
  for (const col of [
    "video_process_status",
    "image_process_status",
    "image_generation_status",
    "image_upload_status",
    "video_upload_status",
  ]) {
    const [chk] = await pool.query(
      `SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'pet_media_collection'
         AND COLUMN_NAME = ?`,
      [col]
    );
    if (Number(chk[0]?.c) === 0) {
      await pool.query(
        `ALTER TABLE pet_media_collection ADD COLUMN \`${col}\` VARCHAR(64) NOT NULL DEFAULT 'pending'`
      );
      logger.info(`Column pet_media_collection.${col}: OK`);
    } else {
      logger.info(`Column pet_media_collection.${col}: already exists`);
    }
  }

  // ── generated_images: drop legacy source_* (use source_assets_json); add pmc FK if missing ─
  const [giHasSdma] = await pool.query(
    `SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'generated_images'
       AND COLUMN_NAME = 'source_drive_media_asset_id'`
  );
  if (Number(giHasSdma[0]?.c) > 0) {
    const [fkGiDma] = await pool.query(
      `SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'generated_images'
         AND CONSTRAINT_NAME = 'fk_generated_images_dma'`
    );
    if (Number(fkGiDma[0]?.c) > 0) {
      await pool.query(`ALTER TABLE generated_images DROP FOREIGN KEY fk_generated_images_dma`);
      logger.info("Dropped fk_generated_images_dma");
    }
    const [idxGiSrc] = await pool.query(
      `SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.STATISTICS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'generated_images'
         AND INDEX_NAME = 'idx_generated_images_source'`
    );
    if (Number(idxGiSrc[0]?.c) > 0) {
      await pool.query(`ALTER TABLE generated_images DROP INDEX idx_generated_images_source`);
      logger.info("Dropped idx_generated_images_source");
    }
    const [giHasSf] = await pool.query(
      `SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'generated_images'
         AND COLUMN_NAME = 'source_file_id'`
    );
    const drops = [];
    if (Number(giHasSf[0]?.c) > 0) drops.push("DROP COLUMN source_file_id");
    drops.push("DROP COLUMN source_drive_media_asset_id");
    await pool.query(`ALTER TABLE generated_images ${drops.join(", ")}`);
    logger.info("Dropped generated_images legacy source columns");
  }

  const [giPmcCol] = await pool.query(
    `SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'generated_images'
       AND COLUMN_NAME = 'pet_media_collection_id'`
  );
  if (Number(giPmcCol[0]?.c) === 0) {
    await pool.query(
      `ALTER TABLE generated_images
       ADD COLUMN pet_media_collection_id INT NULL,
       ADD COLUMN source_assets_json JSON NULL,
       ADD KEY idx_gi_pmc (pet_media_collection_id),
       ADD CONSTRAINT fk_gi_pmc
         FOREIGN KEY (pet_media_collection_id) REFERENCES pet_media_collection (id)
         ON DELETE SET NULL`
    );
    logger.info("Table generated_images: pet_media_collection_id + source_assets_json added");
  } else {
    logger.info("Table generated_images: pet_media_collection_id already exists");
  }

  // ── generated_videos: replace drive_media_assets FK with pet_media_collection FK ─
  const [gvPmcCol] = await pool.query(
    `SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'generated_videos'
       AND COLUMN_NAME = 'pet_media_collection_id'`
  );
  if (Number(gvPmcCol[0]?.c) === 0) {
    const [fkGv] = await pool.query(
      `SELECT COUNT(*) AS c FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'generated_videos'
         AND CONSTRAINT_NAME = 'fk_generated_videos_source_dma'`
    );
    if (Number(fkGv[0]?.c) > 0) {
      await pool.query(`ALTER TABLE generated_videos DROP FOREIGN KEY fk_generated_videos_source_dma`);
    }
    await pool.query(
      `ALTER TABLE generated_videos
       MODIFY COLUMN source_drive_media_asset_id INT NULL,
       ADD COLUMN pet_media_collection_id INT NULL,
       ADD COLUMN source_assets_json JSON NULL,
       ADD KEY idx_gv_pmc (pet_media_collection_id),
       ADD CONSTRAINT fk_gv_pmc
         FOREIGN KEY (pet_media_collection_id) REFERENCES pet_media_collection (id)
         ON DELETE SET NULL`
    );
    logger.info("Table generated_videos: pet_media_collection_id + source_assets_json added");
  } else {
    logger.info("Table generated_videos: pet_media_collection_id already exists");
  }

  logger.info("Migrations complete.");
}
