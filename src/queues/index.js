/**
 * MySQL table names for persisted process queues (see migrate.js).
 * Rows are inserted when POST /api/media/enqueue-pending moves assets from `pending`.
 */
export const IMAGE_PROCESS_QUEUE_TABLE = "image_process_queue";
export const VIDEO_PROCESS_QUEUE_TABLE = "video_process_queue";
