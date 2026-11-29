#!/usr/bin/env node
/*
 * The website's video, from the frames e2e/site-media.e2e.ts records:
 *
 *   node tools/encodeSiteVideo.js <frames dir> <out.mp4> <poster.webp> [width]
 *
 * Chrome (headless, the installed one) encodes the frames as H.264 with
 * WebCodecs, each for as long as frames.json says, and this script writes
 * them into an MP4 (moov first, so it starts playing at once). Every
 * browser plays H.264 MP4. The poster is the last frame.
 */
const fs = require("fs");
const http = require("http");
const path = require("path");
const { chromium } = require("@playwright/test");

const [framesDir, outFile, posterFile, widthArg] = process.argv.slice(2);
if (!framesDir || !outFile || !posterFile) {
  console.error("usage: node tools/encodeSiteVideo.js <frames dir> <out.mp4> <poster.webp> [width]");
  process.exit(1);
}
const width = Number(widthArg ?? 1920);
const bitrate = Number(process.env.SITE_VIDEO_BITRATE ?? 3_000_000);

const PAGE = `<!doctype html><meta charset="utf-8"><canvas id="c"></canvas>
<script>
window.encode = async (width, bitrate) => {
  const { fps, frames } = await (await fetch("frames.json")).json();
  const blob = async (i) => (await fetch(frames[i].file)).blob();
  const first = await createImageBitmap(await blob(0));
  const height = Math.round((first.height * width) / first.width / 2) * 2;
  const bitmap = async (i) => createImageBitmap(await blob(i), { resizeWidth: width, resizeHeight: height, resizeQuality: "high" });
  const chunks = [];
  let description = null;
  let failure = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (meta && meta.decoderConfig && meta.decoderConfig.description) {
        description = new Uint8Array(meta.decoderConfig.description);
      }
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      chunks.push({ key: chunk.type === "key", timestamp: chunk.timestamp, data });
    },
    error: (e) => (failure = e),
  });
  encoder.configure({ codec: "avc1.640028", width, height, bitrate, framerate: fps, avc: { format: "avc" }, latencyMode: "realtime" });
  const durations = new Map();
  let t = 0;
  let sinceKey = Infinity;
  let last = null;
  for (let i = 0; i < frames.length; i++) {
    const img = await bitmap(i);
    const us = Math.round((t * 1e6) / fps);
    const frame = new VideoFrame(img, { timestamp: us, duration: Math.round((frames[i].n * 1e6) / fps) });
    const keyFrame = sinceKey >= 2 * fps;
    encoder.encode(frame, { keyFrame });
    sinceKey = keyFrame ? frames[i].n : sinceKey + frames[i].n;
    durations.set(us, frames[i].n);
    frame.close();
    if (last) last.close();
    last = img;
    t += frames[i].n;
    while (encoder.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 5));
  }
  await encoder.flush();
  if (failure) throw failure;
  const canvas = document.getElementById("c");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d").drawImage(last, 0, 0);
  const poster = new Uint8Array(await (await new Promise((r) => canvas.toBlob(r, "image/webp", 0.9))).arrayBuffer());
  const b64 = (a) => { let s = ""; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000)); return btoa(s); };
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.data.length, 0));
  let o = 0;
  for (const c of chunks) { all.set(c.data, o); o += c.data.length; }
  return {
    fps, width, height,
    description: b64(description),
    samples: chunks.map((c) => ({ key: c.key, size: c.data.length, timestamp: c.timestamp, frames: durations.get(c.timestamp) })),
    data: b64(all),
    poster: b64(poster),
  };
};
</script>`;

// --- MP4 ---

const u8 = (n) => Buffer.from([n & 0xff]);
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const zeros = (n) => Buffer.alloc(n);
const box = (type, ...parts) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([u32(8 + body.length), Buffer.from(type, "ascii"), body]);
};
const fullBox = (type, version, flags, ...parts) => box(type, u8(version), u8(flags >> 16), u16(flags & 0xffff), ...parts);
const MATRIX = Buffer.concat([0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].map(u32));

function mp4({ fps, width, height, description, samples, data }) {
  const TIMESCALE = fps * 1000;
  const total = samples.reduce((n, s) => n + s.frames, 0);
  const mediaDuration = total * 1000;
  const movieDuration = Math.round((total * 1000) / fps); // (ms)
  // stts: runs of equal durations.
  const runs = [];
  for (const s of samples) {
    const d = s.frames * 1000;
    if (runs.length && runs[runs.length - 1][1] === d) runs[runs.length - 1][0]++;
    else runs.push([1, d]);
  }
  const keys = samples.map((s, i) => (s.key ? i + 1 : 0)).filter((i) => i > 0);
  const moov = (chunkOffset) =>
    box(
      "moov",
      fullBox("mvhd", 0, 0, u32(0), u32(0), u32(1000), u32(movieDuration), u32(0x10000), u16(0x100), zeros(10), MATRIX, zeros(24), u32(2)),
      box(
        "trak",
        fullBox("tkhd", 0, 3, u32(0), u32(0), u32(1), u32(0), u32(movieDuration), zeros(8), u16(0), u16(0), u16(0), u16(0), MATRIX, u32(width << 16), u32(height << 16)),
        box(
          "mdia",
          fullBox("mdhd", 0, 0, u32(0), u32(0), u32(TIMESCALE), u32(mediaDuration), u16(0x55c4), u16(0)),
          fullBox("hdlr", 0, 0, u32(0), Buffer.from("vide"), zeros(12), Buffer.from("VideoHandler\0")),
          box(
            "minf",
            fullBox("vmhd", 0, 1, zeros(8)),
            box("dinf", fullBox("dref", 0, 0, u32(1), fullBox("url ", 0, 1))),
            box(
              "stbl",
              fullBox(
                "stsd", 0, 0, u32(1),
                box(
                  "avc1",
                  zeros(6), u16(1), zeros(16), u16(width), u16(height), u32(0x480000), u32(0x480000), u32(0), u16(1), zeros(32), u16(0x18), u16(0xffff),
                  box("avcC", description)
                )
              ),
              fullBox("stts", 0, 0, u32(runs.length), ...runs.flatMap(([n, d]) => [u32(n), u32(d)])),
              fullBox("stss", 0, 0, u32(keys.length), ...keys.map(u32)),
              fullBox("stsc", 0, 0, u32(1), u32(1), u32(samples.length), u32(1)),
              fullBox("stsz", 0, 0, u32(0), u32(samples.length), ...samples.map((s) => u32(s.size))),
              fullBox("stco", 0, 0, u32(1), u32(chunkOffset))
            )
          )
        )
      )
    );
  const ftyp = box("ftyp", Buffer.from("isom"), u32(0x200), Buffer.from("isomiso2avc1mp41"));
  const offset = ftyp.length + moov(0).length + 8;
  return Buffer.concat([ftyp, moov(offset), u32(8 + data.length), Buffer.from("mdat"), data]);
}

(async () => {
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, "http://x").pathname.slice(1));
    if (name === "") {
      res.writeHead(200, { "content-type": "text/html" }).end(PAGE);
      return;
    }
    const file = path.join(framesDir, path.basename(name));
    if (!fs.existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200).end(fs.readFileSync(file));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage();
    // (WebCodecs needs a secure context: localhost is one.)
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const r = await page.evaluate(([w, b]) => window.encode(w, b), [width, bitrate]);
    const ts = r.samples.map((s) => s.timestamp);
    if (ts.some((t, i) => i > 0 && t <= ts[i - 1]) || r.samples.some((s) => !s.frames)) {
      throw new Error("the encoder reordered frames (B-frames); this script writes them in order only");
    }
    const video = mp4({ ...r, description: Buffer.from(r.description, "base64"), data: Buffer.from(r.data, "base64") });
    fs.writeFileSync(outFile, video);
    fs.writeFileSync(posterFile, Buffer.from(r.poster, "base64"));
    const seconds = r.samples.reduce((n, s) => n + s.frames, 0) / r.fps;
    console.log(`${outFile}: ${r.width}×${r.height}, ${seconds.toFixed(1)} s, ${(video.length / 1e6).toFixed(1)} MB; poster ${posterFile}`);
  } finally {
    await browser.close();
    server.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
