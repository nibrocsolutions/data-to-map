import { ArrayBufferTarget, Muxer } from "./vendor/mp4-muxer.js";

export const FPS = 30;

const AVC_CODECS = [
  "avc1.42001E",
  "avc1.42001f",
  "avc1.4d001f",
  "avc1.4d001E",
  "avc1.640028",
  "avc1.64001f",
];

export function exportPixels(aspect) {
  if (aspect === "1:1") return [1080, 1080];
  if (aspect === "9:16") return [1080, 1920];
  return [1920, 1080];
}

export function canEncodeVideo() {
  return (typeof VideoEncoder !== "undefined" && typeof VideoFrame !== "undefined")
    || (typeof MediaRecorder !== "undefined" && typeof HTMLCanvasElement !== "undefined" && "captureStream" in HTMLCanvasElement.prototype);
}

function even(value) {
  const rounded = Math.max(2, Math.round(value));
  return rounded - (rounded % 2);
}

function sizeLadder(width, height) {
  const long = Math.max(width, height);
  const edges = [long];
  for (const edge of [1280, 854]) {
    if (long > edge + 40) edges.push(edge);
  }
  const seen = new Set();
  const sizes = [];
  for (const edge of edges) {
    const scale = Math.min(1, edge / long);
    const next = [even(width * scale), even(height * scale)];
    const key = next.join("x");
    if (seen.has(key)) continue;
    seen.add(key);
    sizes.push(next);
  }
  return sizes;
}

function configAttempts(width, height) {
  const bitrate = Math.max(1_200_000, Math.round(5_000_000 * ((width * height) / (1920 * 1080))));
  const extras = [
    { avc: { format: "avc" }, hardwareAcceleration: "no-preference", framerate: FPS, latencyMode: "quality" },
    { avc: { format: "avc" }, hardwareAcceleration: "no-preference" },
    { avc: { format: "avc" } },
    { hardwareAcceleration: "no-preference", framerate: FPS },
    {},
    { hardwareAcceleration: "prefer-software" },
    { hardwareAcceleration: "prefer-hardware", latencyMode: "realtime" },
  ];
  const attempts = [];
  for (const codec of AVC_CODECS) {
    for (const extra of extras) {
      attempts.push({ family: "avc", config: { codec, width, height, bitrate, ...extra } });
    }
  }
  for (const codec of ["hvc1.1.6.L93.B0", "hev1.1.6.L93.B0"]) {
    attempts.push({
      family: "hevc",
      config: { codec, width, height, bitrate, hardwareAcceleration: "no-preference" },
    });
  }
  return attempts;
}

async function prepareEncoder(width, height) {
  if (typeof VideoEncoder === "undefined" || typeof VideoEncoder.isConfigSupported !== "function") return null;
  for (const [w, h] of sizeLadder(width, height)) {
    for (const attempt of configAttempts(w, h)) {
      try {
        const support = await VideoEncoder.isConfigSupported(attempt.config);
        if (!support?.supported) continue;
        return {
          width: w,
          height: h,
          family: attempt.family,
          config: support.config || attempt.config,
        };
      } catch {
        /* This browser rejects the shape of the config. Try the next one. */
      }
    }
  }
  return null;
}

function isAnnexB(data) {
  if (data.length < 4) return false;
  return data[0] === 0 && data[1] === 0 && (data[2] === 1 || (data[2] === 0 && data[3] === 1));
}

function annexBToAvcc(data) {
  const nalus = [];
  let cursor = 0;
  while (cursor < data.length - 2) {
    let start = -1;
    let code = 0;
    for (let i = cursor; i < data.length - 2; i++) {
      if (data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 1) {
        start = i;
        code = 3;
        break;
      }
      if (i < data.length - 3 && data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 0 && data[i + 3] === 1) {
        start = i;
        code = 4;
        break;
      }
    }
    if (start < 0) break;
    const from = start + code;
    let to = data.length;
    for (let i = from; i < data.length - 2; i++) {
      if (data[i] === 0 && data[i + 1] === 0 && (data[i + 2] === 1 || (i < data.length - 3 && data[i + 2] === 0 && data[i + 3] === 1))) {
        to = i;
        break;
      }
    }
    if (to > from) nalus.push(data.subarray(from, to));
    cursor = to;
  }
  if (!nalus.length) return data;
  let size = 0;
  for (const nalu of nalus) size += 4 + nalu.length;
  const out = new Uint8Array(size);
  let offset = 0;
  for (const nalu of nalus) {
    const length = nalu.length;
    out[offset] = (length >>> 24) & 255;
    out[offset + 1] = (length >>> 16) & 255;
    out[offset + 2] = (length >>> 8) & 255;
    out[offset + 3] = length & 255;
    out.set(nalu, offset + 4);
    offset += 4 + length;
  }
  return out;
}

async function encodeMp4(prepared, { seconds, draw, onProgress, shouldCancel }) {
  const canvas = document.createElement("canvas");
  canvas.width = prepared.width;
  canvas.height = prepared.height;
  const ctx = canvas.getContext("2d", { alpha: false });
  const frames = Math.max(FPS, Math.round(seconds * FPS));
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: prepared.family,
      width: canvas.width,
      height: canvas.height,
      frameRate: FPS,
    },
    fastStart: "in-memory",
    firstTimestampBehavior: "offset",
  });

  let failed = null;
  const frameUs = Math.round(1_000_000 / FPS);
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const bytes = new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);
      const payload = prepared.family === "avc" && isAnnexB(bytes) ? annexBToAvcc(bytes) : bytes;
      muxer.addVideoChunkRaw(
        payload,
        chunk.type,
        chunk.timestamp,
        chunk.duration ?? frameUs,
        meta,
      );
    },
    error: (error) => {
      failed = error;
    },
  });

  try {
    encoder.configure(prepared.config);
    for (let i = 0; i < frames; i++) {
      if (shouldCancel?.()) throw new DOMException("Export canceled.", "AbortError");
      if (failed) throw failed;
      const t = frames === 1 ? 1 : i / (frames - 1);
      draw(ctx, t);
      const frame = new VideoFrame(canvas, { timestamp: i * frameUs, duration: frameUs });
      encoder.encode(frame, { keyFrame: i % (FPS * 2) === 0 });
      frame.close();
      if (i % 3 === 0) {
        onProgress?.(i / frames, "Encoding");
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    await encoder.flush();
    if (failed) throw failed;
    muxer.finalize();
    onProgress?.(1, "Encoding");
    return new Blob([target.buffer], { type: "video/mp4" });
  } finally {
    try { encoder.close(); } catch { /* already closed */ }
  }
}

function recorderType() {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return "";
  const types = [
    "video/mp4;codecs=avc1.42E01E",
    "video/mp4;codecs=avc1",
    "video/mp4",
    "video/webm;codecs=vp8",
    "video/webm;codecs=vp9",
    "video/webm",
  ];
  return types.find((type) => MediaRecorder.isTypeSupported(type)) || "";
}

function canRecordCanvas() {
  return Boolean(recorderType()) && typeof HTMLCanvasElement !== "undefined" && "captureStream" in HTMLCanvasElement.prototype;
}

async function recordCanvas({ width, height, seconds, draw, onProgress, shouldCancel }) {
  const [w, h] = sizeLadder(width, height)[1] || sizeLadder(width, height)[0];
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { alpha: false });
  const probe = canvas.captureStream(0).getVideoTracks()[0];
  const manual = typeof probe?.requestFrame === "function";
  probe?.stop();
  const stream = canvas.captureStream(manual ? 0 : FPS);
  const track = stream.getVideoTracks()[0];
  const mime = recorderType();
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 5_000_000 });
  const chunks = [];
  recorder.addEventListener("dataavailable", (event) => {
    if (event.data?.size) chunks.push(event.data);
  });
  const stopped = new Promise((resolve, reject) => {
    recorder.addEventListener("stop", () => {
      const type = mime.split(";")[0] || "video/webm";
      resolve(new Blob(chunks, { type }));
    }, { once: true });
    recorder.addEventListener("error", () => reject(new Error("The recording failed.")), { once: true });
  });

  const frames = Math.max(FPS, Math.round(seconds * FPS));
  const frameMs = 1000 / FPS;
  recorder.start(200);
  const started = performance.now();
  for (let i = 0; i < frames; i++) {
    if (shouldCancel?.()) {
      recorder.stop();
      throw new DOMException("Export canceled.", "AbortError");
    }
    const t = frames === 1 ? 1 : i / (frames - 1);
    draw(ctx, t);
    if (typeof track.requestFrame === "function") track.requestFrame();
    onProgress?.(i / frames, "Recording");
    const wait = started + (i + 1) * frameMs - performance.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  }
  if (recorder.state !== "inactive") recorder.stop();
  const blob = await stopped;
  const ext = blob.type.includes("mp4") ? "mp4" : "webm";
  onProgress?.(1, "Recording");
  return { blob, mime: blob.type, ext };
}

/**
 * Build a video of the animation. Prefers an H.264 or HEVC MP4 from WebCodecs,
 * which works in current Chrome and Safari. If that encoder refuses every
 * format, fall back to a realtime recording (MP4 or WebM).
 */
export async function encodeVideo(options) {
  const prepared = await prepareEncoder(options.width, options.height);
  if (prepared) {
    try {
      const blob = await encodeMp4(prepared, options);
      return { blob, mime: "video/mp4", ext: "mp4" };
    } catch (error) {
      if (error?.name === "AbortError" || !canRecordCanvas()) throw error;
    }
  }
  if (canRecordCanvas()) return recordCanvas(options);
  throw new Error("This browser couldn’t build a video. Save a poster instead.");
}
