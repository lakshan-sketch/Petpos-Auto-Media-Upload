import { spawn } from "child_process";
import { unlink } from "fs/promises";
import { join, parse } from "path";

const EXT_TO_MIME = {
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mkv": "video/x-matroska",
  ".avi": "video/x-msvideo",
  ".m4v": "video/x-m4v",
};

function mimeForExt(ext) {
  const e = ext.toLowerCase();
  return EXT_TO_MIME[e] || "video/mp4";
}

function runFfmpeg(ffmpegBin, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegBin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    child.stderr?.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (err) => {
      reject(
        err.code === "ENOENT"
          ? new Error(
              `FFmpeg not found (${ffmpegBin}). Install FFmpeg and/or set FFMPEG_PATH in .env.`
            )
          : err
      );
    });
    child.on("close", (code) => {
      if (code === 0) resolve(stderr);
      else
        reject(
          new Error(
            `ffmpeg exited with code ${code}: ${stderr.slice(-4000) || "(no stderr)"}`
          )
        );
    });
  });
}

/**
 * Strip audio from a video file on disk. Tries stream copy first; falls back to H.264 + MP4.
 *
 * @param {{ inputPath: string, workDir: string, sourceFileName: string, ffmpegBin?: string }} opts
 * @returns {Promise<{ outputPath: string, outputFileName: string, mimeType: string }>}
 */
export async function muteVideoToFile({
  inputPath,
  workDir,
  sourceFileName,
  ffmpegBin = "ffmpeg",
}) {
  const parsed = parse(sourceFileName);
  const base = parsed.name || "video";
  const origExt = parsed.ext || ".mp4";
  const copyOut = join(workDir, `${base}_muted${origExt}`);

  const argsCopy = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-i",
    inputPath,
    "-map",
    "0:v",
    "-an",
    "-c",
    "copy",
    copyOut,
  ];

  try {
    await runFfmpeg(ffmpegBin, argsCopy);
    return {
      outputPath: copyOut,
      outputFileName: `${base}_muted${origExt}`,
      mimeType: mimeForExt(origExt),
    };
  } catch {
    await unlink(copyOut).catch(() => {});
    const mp4Name = `${base}_muted.mp4`;
    const mp4Out = join(workDir, mp4Name);
    const argsReencode = [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-i",
      inputPath,
      "-map",
      "0:v",
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "23",
      "-an",
      "-movflags",
      "+faststart",
      mp4Out,
    ];
    await runFfmpeg(ffmpegBin, argsReencode);
    return {
      outputPath: mp4Out,
      outputFileName: mp4Name,
      mimeType: "video/mp4",
    };
  }
}
