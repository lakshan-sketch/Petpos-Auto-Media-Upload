/**
 * Processing workflow statuses for drive_media_assets.
 * Image and video pipelines use disjoint status sets (except initial "pending").
 */

export const IMAGE_STATUSES = Object.freeze({
  PENDING: "pending",
  QUALITY_CHECK_QUEUED: "quality-check-queued",
  QUALITY_CHECK_COMPLETED: "quality-check-completed",
  QUALITY_CHECK_FAILED: "quality-check-failed",
  GENERATE_NEW_IMAGE_QUEUED: "generate-new-image-queued",
  GENERATE_NEW_IMAGE_FAILED: "generate-new-image-failed",
  GENERATE_NEW_IMAGE_COMPLETED: "generate-new-image-completed",
});

export const VIDEO_STATUSES = Object.freeze({
  PENDING: "pending",
  PREPROCESSING_QUEUED: "preprocessing-queued",
  PREPROCESSING_COMPLETED: "preprocessing-completed",
  PREPROCESSING_FAILED: "preprocessing-failed",
});

/** All valid status strings (for documentation / validation). */
export const ALL_STATUSES = new Set([
  ...Object.values(IMAGE_STATUSES),
  ...Object.values(VIDEO_STATUSES),
]);

const IMAGE_STATUS_SET = new Set(Object.values(IMAGE_STATUSES));
const VIDEO_STATUS_SET = new Set(Object.values(VIDEO_STATUSES));

export function isImageStatus(status) {
  return IMAGE_STATUS_SET.has(status);
}

export function isVideoStatus(status) {
  return VIDEO_STATUS_SET.has(status);
}

/**
 * Next status when moving from pending into the appropriate queue.
 */
export function queuedStatusForMediaType(mediaType) {
  if (mediaType === "image") return IMAGE_STATUSES.QUALITY_CHECK_QUEUED;
  if (mediaType === "video") return VIDEO_STATUSES.PREPROCESSING_QUEUED;
  return null;
}
