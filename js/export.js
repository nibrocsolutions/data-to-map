import { ArrayBufferTarget, Muxer } from "./vendor/mp4-muxer.js";

export const FPS = 30;

export function exportPixels(aspect) {
  if (aspect === "1:1") return [1080, 1080];
  if (aspect === "9:16") return [1080, 1920];
  return [1920, 1080];
}

const CODECS = ["avc1.42001f", "avc1.4d001f", "avc1.640028", "avc1.640033"];

async function configureEncoder(encoder, width, height) {
  const bitrate = Math.max(1_500_000, Math.round(7_000_000 * ((width * height) / (1920 * 1080))));
  const attempts = [];
  for (const codec of CODECS) {
    for (const hardwareAcceleration of ["no-preference", "prefer-software", "prefer-hardware"]) {
      attempts.push({
        codec,
        width,
        height,
        bitrate,
        framerate: FPS,
        avc: { format: "avc" },
        latencyMode: "quality",
        hardwareAcceleration,
      });
    }
  }
  let lastError = null;
  for (const config of attempts) {
    try {
      if (typeof VideoEncoder.isConfigSupported === "function") {
        const support = await VideoEncoder.isConfigSupported(config);
        if (support && support.supported === false) continue;
      }
      encoder.configure(config);
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("H.264 encoding isn’t available in this browser.");
}

export function canEncodeVideo() {
  return typeof VideoEncoder !== "undefined" && typeof VideoFrame !== "undefined";
}

/**
 * Render `frameCount` frames with `draw(ctx, t)` and mux them to an H.264 MP4.
 * `t` runs from 0 to 1, inclusive of the final poster frame.
 */
export async function encodeMp4({ width, height, seconds, draw, onProgress, shouldCancel }) {
  if (!canEncodeVideo()) {
    throw new Error("This browser can’t encode video. Save a poster image instead.");
  }
  const canvas = document.createElement("canvas");
  canvas.width = width - (width % 2);
  canvas.height = height - (height % 2);
  const ctx = canvas.getContext("2d", { alpha: false });
  const frames = Math.max(FPS, Math.round(seconds * FPS));
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: "avc", width: canvas.width, height: canvas.height, frameRate: FPS },
    fastStart: "in-memory",
    firstTimestampBehavior: "offset",
  });

  let failed = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (error) => {
      failed = error;
    },
  });

  try {
    await configureEncoder(encoder, canvas.width, canvas.height);
    const frameUs = Math.round(1_000_000 / FPS);
    for (let i = 0; i < frames; i++) {
      if (shouldCancel?.()) throw new DOMException("Export canceled.", "AbortError");
      if (failed) throw failed;
      const t = frames === 1 ? 1 : i / (frames - 1);
      draw(ctx, t);
      const frame = new VideoFrame(canvas, { timestamp: i * frameUs, duration: frameUs });
      encoder.encode(frame, { keyFrame: i % (FPS * 2) === 0 });
      frame.close();
      if (i % 3 === 0) {
        onProgress?.(i / frames);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    await encoder.flush();
    if (failed) throw failed;
    muxer.finalize();
    onProgress?.(1);
    return new Blob([target.buffer], { type: "video/mp4" });
  } finally {
    try { encoder.close(); } catch { /* already closed */ }
  }
}
