// The World in One Day — Friday 4 December 2026
// A pure-TypeScript rasteriser: draws the whole 1024x1024 news image from
// bundled font atlases (fonts/*.raw + metrics.json) and coastline data
// (map.json). No network at runtime, no system font paths, deterministic.
// Writes entry.png to MAKEFUN_OUTPUT_DIR (or ./out).

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import * as zlib from "node:zlib";

const W = 1024;
const H = 1024;

const ROOT = path.dirname(fileURLToPath(import.meta.url));

// ---------- colour helpers ----------
type RGB = [number, number, number];
function rgb(hex: string): RGB {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ---------- CRC32 (PNG chunks) ----------
const CRC_TABLE: number[] = [];
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
function encodePNG(rgba: Uint8Array, w: number, h: number): Buffer {
  // RGB, 8-bit, filter Sub (1) on every row — compresses flat colour well.
  const stride = w * 3;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 1;
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 4;
      const d = rowStart + 1 + x * 3;
      const leftR = x > 0 ? rgba[s - 4] : 0;
      const leftG = x > 0 ? rgba[s - 3] : 0;
      const leftB = x > 0 ? rgba[s - 2] : 0;
      raw[d] = (rgba[s] - leftR) & 255;
      raw[d + 1] = (rgba[s + 1] - leftG) & 255;
      raw[d + 2] = (rgba[s + 2] - leftB) & 255;
    }
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------- canvas ----------
class Canvas {
  buf: Uint8Array;
  constructor() {
    this.buf = new Uint8Array(W * H * 4);
  }
  fill(c: RGB): void {
    for (let i = 0; i < W * H; i++) {
      this.buf[i * 4] = c[0];
      this.buf[i * 4 + 1] = c[1];
      this.buf[i * 4 + 2] = c[2];
      this.buf[i * 4 + 3] = 255;
    }
  }
  set(x: number, y: number, c: RGB): void {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = (y * W + x) * 4;
    this.buf[i] = c[0];
    this.buf[i + 1] = c[1];
    this.buf[i + 2] = c[2];
    this.buf[i + 3] = 255;
  }
  blend(x: number, y: number, c: RGB, a: number): void {
    if (x < 0 || y < 0 || x >= W || y >= H || a <= 0) return;
    if (a >= 255) {
      this.set(x, y, c);
      return;
    }
    const i = (y * W + x) * 4;
    const inv = 255 - a;
    this.buf[i] = (c[0] * a + this.buf[i] * inv) / 255;
    this.buf[i + 1] = (c[1] * a + this.buf[i + 1] * inv) / 255;
    this.buf[i + 2] = (c[2] * a + this.buf[i + 2] * inv) / 255;
  }
  rect(x: number, y: number, w: number, h: number, c: RGB): void {
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(W, Math.round(x + w));
    const y1 = Math.min(H, Math.round(y + h));
    for (let yy = y0; yy < y1; yy++) {
      for (let xx = x0; xx < x1; xx++) this.set(xx, yy, c);
    }
  }
  // 1px outline
  frame(x: number, y: number, w: number, h: number, c: RGB): void {
    this.rect(x, y, w, 1, c);
    this.rect(x, y + h - 1, w, 1, c);
    this.rect(x, y, 1, h, c);
    this.rect(x + w - 1, y, 1, h, c);
  }
  circle(cx: number, cy: number, r: number, c: RGB): void {
    const rr = Math.round(r);
    for (let dy = -rr; dy <= rr; dy++) {
      const dx = Math.floor(Math.sqrt(rr * rr - dy * dy));
      for (let xx = -dx; xx <= dx; xx++) this.set(Math.round(cx) + xx, Math.round(cy) + dy, c);
    }
  }
  ring(cx: number, cy: number, r: number, c: RGB): void {
    const rr = Math.round(r);
    for (let a = 0; a < 360; a += 1) {
      const rad = (a * Math.PI) / 180;
      this.set(Math.round(cx + rr * Math.cos(rad)), Math.round(cy + rr * Math.sin(rad)), c);
    }
  }
  line(x0: number, y0: number, x1: number, y1: number, c: RGB, thick = 1): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy)));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const px = x0 + dx * t;
      const py = y0 + dy * t;
      if (thick <= 1) this.set(Math.round(px), Math.round(py), c);
      else this.circle(px, py, thick / 2, c);
    }
  }
  polyline(pts: [number, number][], c: RGB, thick = 1, close = false): void {
    for (let i = 0; i + 1 < pts.length; i++) {
      this.line(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], c, thick);
    }
    if (close && pts.length > 2) {
      this.line(pts[pts.length - 1][0], pts[pts.length - 1][1], pts[0][0], pts[0][1], c, thick);
    }
  }
  // even-odd scanline polygon fill
  polygon(pts: [number, number][], c: RGB): void {
    if (pts.length < 3) return;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      minY = Math.min(minY, p[1]);
      maxY = Math.max(maxY, p[1]);
    }
    const y0 = Math.max(0, Math.ceil(minY));
    const y1 = Math.min(H - 1, Math.floor(maxY));
    for (let y = y0; y <= y1; y++) {
      const xs: number[] = [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) {
          const t = (y - a[1]) / (b[1] - a[1]);
          xs.push(a[0] + t * (b[0] - a[0]));
        }
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const x0 = Math.max(0, Math.ceil(xs[k]));
        const x1 = Math.min(W - 1, Math.floor(xs[k + 1]));
        for (let x = x0; x <= x1; x++) this.set(x, y, c);
      }
    }
  }
  roundRect(x: number, y: number, w: number, h: number, r: number, c: RGB): void {
    this.rect(x + r, y, w - 2 * r, h, c);
    this.rect(x, y + r, w, h - 2 * r, c);
    this.circle(x + r, y + r, r, c);
    this.circle(x + w - r, y + r, r, c);
    this.circle(x + r, y + h - r, r, c);
    this.circle(x + w - r, y + h - r, r, c);
  }
}

// ---------- fonts (bundled atlases) ----------
interface Glyph {
  a: number;
  x: number;
  y: number;
  w: number;
  h: number;
  ox: number;
  oy: number;
}
interface FontFace {
  name: string;
  size: number;
  ascent: number;
  atlasW: number;
  atlasH: number;
  data: Buffer;
  glyphs: Record<string, Glyph>;
}

const FONTS: Record<string, FontFace> = {};
function loadFont(name: string): FontFace {
  const metrics = JSON.parse(
    fs.readFileSync(path.join(ROOT, "fonts", "metrics.json"), "utf8"),
  ) as Record<string, Record<string, unknown>>;
  const m = metrics[name] as Record<string, unknown>;
  const atlas = m["_atlas"] as { w: number; h: number };
  const glyphs: Record<string, Glyph> = {};
  for (const k of Object.keys(m)) {
    if (k === "_atlas" || k === "ascent" || k === "descent" || k === "size") continue;
    glyphs[k] = m[k] as Glyph;
  }
  const face: FontFace = {
    name,
    size: m["size"] as number,
    ascent: m["ascent"] as number,
    atlasW: atlas.w,
    atlasH: atlas.h,
    data: fs.readFileSync(path.join(ROOT, "fonts", `atlas-${name}.raw`)),
    glyphs,
  };
  FONTS[name] = face;
  return face;
}

function glyphOf(face: FontFace, ch: string): Glyph {
  return face.glyphs[ch] || face.glyphs[" "] || { a: 20, x: 0, y: 0, w: 0, h: 0, ox: 0, oy: 0 };
}

function textWidth(text: string, face: FontFace, size: number): number {
  const s = size / face.size;
  let w = 0;
  for (const ch of text) w += glyphOf(face, ch).a * s;
  return w;
}

// Draw text at (x, baselineY). Returns width drawn.
function drawText(cv: Canvas, text: string, x: number, baselineY: number, face: FontFace, size: number, color: RGB): number {
  const s = size / face.size;
  let pen = x;
  for (const ch of text) {
    const g = glyphOf(face, ch);
    if (g.w > 0 && g.h > 0) {
      const dw = Math.max(1, Math.round(g.w * s));
      const dh = Math.max(1, Math.round(g.h * s));
      const dx0 = Math.round(pen + g.ox * s);
      const dy0 = Math.round(baselineY + g.oy * s);
      // box-sample the atlas alpha for this glyph
      for (let dy = 0; dy < dh; dy++) {
        const sy0 = (dy / dh) * g.h;
        const sy1 = ((dy + 1) / dh) * g.h;
        for (let dx = 0; dx < dw; dx++) {
          const sx0 = (dx / dw) * g.w;
          const sx1 = ((dx + 1) / dw) * g.w;
          let sum = 0;
          let n = 0;
          const steps = s < 1 ? 2 : 1;
          for (let a = 0; a < steps; a++) {
            for (let b = 0; b < steps; b++) {
              const sx = Math.min(g.w - 1, Math.floor(sx0 + ((sx1 - sx0) * (a + 0.5)) / steps));
              const sy = Math.min(g.h - 1, Math.floor(sy0 + ((sy1 - sy0) * (b + 0.5)) / steps));
              sum += face.data[(g.y + sy) * face.atlasW + (g.x + sx)];
              n++;
            }
          }
          const alpha = Math.round(sum / n);
          if (alpha > 8) cv.blend(dx0 + dx, dy0 + dy, color, alpha);
        }
      }
    }
    pen += g.a * s;
  }
  return pen - x;
}

function drawTextCentered(cv: Canvas, text: string, cx: number, baselineY: number, face: FontFace, size: number, color: RGB): void {
  const w = textWidth(text, face, size);
  drawText(cv, text, cx - w / 2, baselineY, face, size, color);
}

// Word-wrap into at most maxLines lines; overflow merges into the last
// line, trimmed with an ellipsis if it still does not fit.
function wrapText(text: string, face: FontFace, size: number, maxW: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter((w) => w.length > 0);
  const lines: string[] = [];
  let cur = "";
  for (const word of words) {
    const trial = cur ? cur + " " + word : word;
    if (textWidth(trial, face, size) <= maxW || !cur) {
      cur = trial;
    } else {
      lines.push(cur);
      cur = word;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length <= maxLines) return lines;
  let last = lines[maxLines - 1];
  for (let i = maxLines; i < lines.length; i++) last += " " + lines[i];
  while (textWidth(last + " …", face, size) > maxW && last.length > 0) {
    last = last.slice(0, -1);
  }
  return [...lines.slice(0, maxLines - 1), last + " …"];
}

// ---------- status chips ----------
type ChipKind = "CONFIRMED" | "OFFICIAL" | "CLAIM" | "TODAY";
const CHIP_STYLE: Record<ChipKind, { fg: RGB; bg: RGB }> = {
  CONFIRMED: { fg: rgb("#1E7A46"), bg: rgb("#D9EDDF") },
  OFFICIAL: { fg: rgb("#1F4E79"), bg: rgb("#DCE6F2") },
  CLAIM: { fg: rgb("#A93226"), bg: rgb("#F8DCD8") },
  TODAY: { fg: rgb("#6C3483"), bg: rgb("#EADCF2") },
};
function chipWidth(kind: ChipKind, size: number): number {
  return textWidth(kind, FONTS["sans-bold"], size) + 10;
}
function drawChip(cv: Canvas, kind: ChipKind, x: number, y: number, size = 8): number {
  const st = CHIP_STYLE[kind];
  const w = chipWidth(kind, size);
  const h = size + 7;
  cv.roundRect(x, y, w, h, 3, st.bg);
  cv.frame(Math.round(x), Math.round(y), Math.round(w), Math.round(h), st.fg);
  drawText(cv, kind, x + 5, y + h - 4, FONTS["sans-bold"], size, st.fg);
  return w;
}

// ---------- flat illustration scenes ----------
const C = {
  paper: rgb("#FBF3E2"),
  cream: rgb("#FFFDF7"),
  ink: rgb("#22302B"),
  muted: rgb("#5C6B64"),
  teal: rgb("#0E4B4B"),
  tealDark: rgb("#0A3838"),
  tealSoft: rgb("#A8C4B8"),
  orange: rgb("#C85A2E"),
  orangeSoft: rgb("#F3D9C8"),
  gold: rgb("#B98A1F"),
  goldSoft: rgb("#F0DFA8"),
  red: rgb("#C0392B"),
  border: rgb("#E0D5BC"),
  night: rgb("#274156"),
  dusk: rgb("#4A3A5E"),
  sea: rgb("#1F4E5F"),
};

function drawScene(cv: Canvas, kind: string, x: number, y: number, w: number, h: number): void {
  if (kind === "kyiv") {
    // dusk sky, half-mast flag, candles
    cv.rect(x, y, w, h, C.night);
    cv.rect(x, y + h * 0.62, w, h * 0.38, rgb("#1B2F42"));
    // flag pole
    cv.rect(x + w * 0.62, y + h * 0.12, 3, h * 0.78, rgb("#E8DCC0"));
    // flag at half mast: blue over yellow
    cv.rect(x + w * 0.62 + 3, y + h * 0.22, w * 0.26, h * 0.13, rgb("#2E6DB4"));
    cv.rect(x + w * 0.62 + 3, y + h * 0.35, w * 0.26, h * 0.13, rgb("#F2C230"));
    // candles
    const cw = w * 0.07;
    for (let i = 0; i < 3; i++) {
      const cx = x + w * (0.14 + i * 0.12);
      const ch = h * (0.34 - i * 0.05);
      cv.rect(cx, y + h * 0.9 - ch, cw, ch, rgb("#F5EDD6"));
      cv.circle(cx + cw / 2, y + h * 0.9 - ch - 5, 3.5, rgb("#F2A93B"));
    }
    // small stars
    cv.circle(x + w * 0.15, y + h * 0.16, 1.5, C.goldSoft);
    cv.circle(x + w * 0.3, y + h * 0.1, 1.5, C.goldSoft);
    cv.circle(x + w * 0.9, y + h * 0.2, 1.5, C.goldSoft);
  } else if (kind === "rbi") {
    // central-bank building on burnt orange, big rate
    cv.rect(x, y, w, h, C.orange);
    cv.rect(x + w * 0.1, y + h * 0.52, w * 0.8, h * 0.34, rgb("#FFF6E6"));
    // pediment
    cv.polygon(
      [
        [x + w * 0.08, y + h * 0.52],
        [x + w * 0.5, y + h * 0.30],
        [x + w * 0.92, y + h * 0.52],
      ],
      rgb("#FFF6E6"),
    );
    // columns
    for (let i = 0; i < 4; i++) {
      cv.rect(x + w * (0.18 + i * 0.19), y + h * 0.56, w * 0.05, h * 0.28, C.orange);
    }
    drawText(cv, "6.00%", x + w * 0.5 - textWidth("6.00%", FONTS["sans-bold"], 21) / 2, y + 17, FONTS["sans-bold"], 21, rgb("#FFF6E6"));
  } else if (kind === "hormuz") {
    // dusk strait, tanker, mine, burst
    cv.rect(x, y, w, h * 0.55, C.dusk);
    cv.rect(x, y + h * 0.55, w, h * 0.45, C.sea);
    cv.circle(x + w * 0.82, y + h * 0.2, 9, rgb("#E8C97A"));
    // tanker hull
    cv.rect(x + w * 0.08, y + h * 0.6, w * 0.56, h * 0.16, rgb("#1B2F42"));
    cv.rect(x + w * 0.5, y + h * 0.44, w * 0.12, h * 0.16, rgb("#E8DCC0"));
    cv.rect(x + w * 0.56, y + h * 0.4, w * 0.04, h * 0.2, rgb("#C0392B"));
    // mine with spikes
    const mx = x + w * 0.78;
    const my = y + h * 0.78;
    for (let a = 0; a < 360; a += 45) {
      const rad = (a * Math.PI) / 180;
      cv.line(mx, my, mx + 11 * Math.cos(rad), my + 11 * Math.sin(rad), rgb("#141414"), 2);
    }
    cv.circle(mx, my, 7, rgb("#141414"));
    // fire burst above tanker
    for (let a = 0; a < 8; a++) {
      const rad = (a * Math.PI) / 4;
      cv.line(x + w * 0.3, y + h * 0.42, x + w * 0.3 + 12 * Math.cos(rad), y + h * 0.42 + 12 * Math.sin(rad), rgb("#F2A93B"), 2);
    }
    cv.circle(x + w * 0.3, y + h * 0.42, 5, rgb("#F2A93B"));
  } else {
    // medium mini-scenes: coloured band + one motif
    const bands: Record<string, RGB> = {
      papua: rgb("#8C3B2E"), kim: rgb("#1F3A5F"), jobs: rgb("#0E4B4B"), kospi: rgb("#3A2E2E"),
      bolton: rgb("#6B4A2A"), sarov: rgb("#4A4A4A"), duterte: rgb("#5B2D6B"), italy: rgb("#1E6B3A"),
      mercosur: rgb("#2E6DB4"), chess: rgb("#22302B"), riyadh: rgb("#1B2F42"), sydney: rgb("#C85A2E"),
    };
    cv.rect(x, y, w, h, bands[kind] || C.teal);
    if (kind === "papua") {
      cv.polygon([[x, y + h], [x + w * 0.3, y + h * 0.25], [x + w * 0.55, y + h]], rgb("#E8DCC0"));
      cv.polygon([[x + w * 0.4, y + h], [x + w * 0.7, y + h * 0.1], [x + w, y + h]], rgb("#C9A227"));
    } else if (kind === "kim") {
      cv.rect(x + w * 0.1, y + h * 0.3, w * 0.8, h * 0.4, rgb("#E8DCC0"));
      for (let i = 0; i < 4; i++) cv.rect(x + w * (0.16 + i * 0.18), y + h * 0.4, w * 0.1, h * 0.18, C.night);
      cv.line(x, y + h * 0.82, x + w, y + h * 0.82, rgb("#E8DCC0"), 2);
    } else if (kind === "jobs" || kind === "kospi") {
      const col = kind === "jobs" ? rgb("#F2C230") : rgb("#E74C3C");
      cv.polyline(
        [
          [x + w * 0.08, y + h * 0.3],
          [x + w * 0.35, y + h * 0.45],
          [x + w * 0.6, y + h * 0.35],
          [x + w * 0.92, y + h * 0.75],
        ],
        col, 2,
      );
      cv.polygon(
        [[x + w * 0.92, y + h * 0.75], [x + w * 0.8, y + h * 0.72], [x + w * 0.88, y + h * 0.58]],
        col,
      );
    } else if (kind === "bolton") {
      cv.rect(x + w * 0.2, y + h * 0.3, w * 0.4, h * 0.22, rgb("#E8DCC0"));
      cv.line(x + w * 0.6, y + h * 0.4, x + w * 0.88, y + h * 0.62, rgb("#E8DCC0"), 3);
      cv.rect(x + w * 0.12, y + h * 0.72, w * 0.76, h * 0.1, rgb("#C9A227"));
    } else if (kind === "sarov") {
      for (let a = 0; a < 8; a++) {
        const rad = (a * Math.PI) / 4;
        cv.line(x + w * 0.5, y + h * 0.5, x + w * 0.5 + (w * 0.42) * Math.cos(rad), y + h * 0.5 + (h * 0.42) * Math.sin(rad), rgb("#F2A93B"), 2);
      }
      cv.circle(x + w * 0.5, y + h * 0.5, 5, rgb("#F2A93B"));
    } else if (kind === "duterte") {
      cv.rect(x + w * 0.3, y + h * 0.55, w * 0.4, h * 0.3, rgb("#E8DCC0"));
      for (let i = 0; i < 3; i++) cv.rect(x + w * (0.2 + i * 0.28), y + h * 0.3, w * 0.08, h * 0.5, rgb("#E8DCC0"));
    } else if (kind === "italy") {
      cv.rect(x, y, w, h * 0.34, rgb("#1E6B3A"));
      cv.rect(x, y + h * 0.34, w, h * 0.33, rgb("#F5EDD6"));
      cv.rect(x, y + h * 0.67, w, h * 0.33, rgb("#A93226"));
      cv.line(x, y + h * 0.5, x + w, y + h * 0.5, rgb("#22302B"), 2);
    } else if (kind === "mercosur") {
      cv.rect(x + w * 0.12, y + h * 0.2, w * 0.3, h * 0.5, rgb("#2E9E5B"));
      cv.rect(x + w * 0.58, y + h * 0.2, w * 0.3, h * 0.5, rgb("#7FB3D5"));
      cv.rect(x + w * 0.12, y + h * 0.2, w * 0.3, h * 0.16, rgb("#F2C230"));
    } else if (kind === "chess") {
      const s = w / 8;
      for (let r = 0; r < 2; r++) {
        for (let cIdx = 0; cIdx < 8; cIdx++) {
          if ((r + cIdx) % 2 === 0) cv.rect(x + cIdx * s, y + r * (h / 2), s + 1, h / 2 + 1, rgb("#F5EDD6"));
        }
      }
      cv.circle(x + w * 0.5, y + h * 0.5, 5, rgb("#C0392B"));
    } else if (kind === "riyadh") {
      cv.polyline(
        [
          [x + w * 0.1, y + h * 0.85],
          [x + w * 0.45, y + h * 0.4],
          [x + w * 0.85, y + h * 0.25],
        ],
        rgb("#F2A93B"), 2,
      );
      cv.circle(x + w * 0.85, y + h * 0.25, 3, rgb("#F2A93B"));
      cv.circle(x + w * 0.2, y + h * 0.2, 1.5, rgb("#F5EDD6"));
      cv.circle(x + w * 0.45, y + h * 0.15, 1.5, rgb("#F5EDD6"));
    } else if (kind === "sydney") {
      cv.circle(x + w * 0.5, y + h * 0.5, 8, rgb("#F2C230"));
      for (let a = 0; a < 8; a++) {
        const rad = (a * Math.PI) / 4;
        cv.line(x + w * 0.5 + 11 * Math.cos(rad), y + h * 0.5 + 11 * Math.sin(rad), x + w * 0.5 + 16 * Math.cos(rad), y + h * 0.5 + 16 * Math.sin(rad), rgb("#F2C230"), 2);
      }
    }
  }
}

// ---------- content (Friday 4 December 2026 — from the research file) ----------
interface Hero {
  n: number;
  scene: string;
  kicker: string;
  headline: string;
  summary: string;
  soWhat: string;
  source: string;
  chip: ChipKind;
}
const HEROES: Hero[] = [
  {
    n: 1, scene: "kyiv", kicker: "UKRAINE · WAR",
    headline: "Kyiv mourns its dead as flags fly at half-mast",
    summary: "The capital held a day of mourning for 13 civilians killed in Russian strikes on 2–3 Dec. Fresh missiles hit the city again on Friday evening.",
    soWhat: "The toll, later put at 14, shows the war reaching into the capital.",
    source: "Kyiv City Admin · Reuters", chip: "CONFIRMED",
  },
  {
    n: 2, scene: "rbi", kicker: "INDIA · ECONOMY",
    headline: "India stuns markets with a half-point hike to 6.00%",
    summary: "The Reserve Bank raised its repo rate by 50bp — twice the expected move — as inflation tops its 6% ceiling. The vote was 5–1; growth forecast up to 7.5%.",
    soWhat: "Borrowing gets dearer, but the bank bets growth can take it.",
    source: "Reserve Bank of India", chip: "OFFICIAL",
  },
  {
    n: 3, scene: "hormuz", kicker: "STRAIT OF HORMUZ · CLAIM",
    headline: "Iran claims three more tankers hit sea mines",
    summary: "The Revolutionary Guards say three tankers hit mines and caught fire. No ship was named; Reuters could not verify it. US Central Command says the lanes are clear.",
    soWhat: "Unverified — but a fifth of the world's seaborne oil passes this strait.",
    source: "IRGC via state TV · Reuters", chip: "CLAIM",
  },
];

interface Medium {
  n: number;
  scene: string;
  headline: string;
  summary: string;
  chip: ChipKind;
}
const MEDIUMS: Medium[] = [
  { n: 4, scene: "papua", headline: "Papua unrest toll rises to 62", summary: "Police say 39 died in Wamena, 69 hurt, 11,111 displaced after riots began Tuesday.", chip: "OFFICIAL" },
  { n: 5, scene: "kim", headline: "Kim home by dawn train after China visit", summary: "The North Korean leader crossed back at Sinuiju, ending his first state visit.", chip: "OFFICIAL" },
  { n: 6, scene: "jobs", headline: "US payrolls shrink 6,000; jobless 4.0%", summary: "November shed jobs vs a +90,000 forecast, yet jobless fell as 178,000 left work.", chip: "OFFICIAL" },
  { n: 7, scene: "kospi", headline: "Kospi plunges 5.01% as AI stocks sink", summary: "Seoul's index swung from +1.83% to a 5% loss after a report on OpenAI revenue.", chip: "CONFIRMED" },
  { n: 8, scene: "bolton", headline: "Bolton gets six months in prison", summary: "Ex-security adviser sentenced over classified notes; fined $2.25m, pension lost.", chip: "OFFICIAL" },
  { n: 9, scene: "sarov", headline: "Blast at Sarov nuclear centre kills five", summary: "Authorities said Friday a charge self-detonated; radiation normal.", chip: "OFFICIAL" },
  { n: 10, scene: "duterte", headline: "Duterte takes the stand at her trial", summary: "The vice president defended herself on day 49, disputing a P817.87m wealth figure.", chip: "CONFIRMED" },
  { n: 11, scene: "italy", headline: "Italy's 24-hour strike halts trains, flights", summary: "Grassroots unions stopped rail, air, schools and offices, demanding higher wages.", chip: "CONFIRMED" },
  { n: 12, scene: "mercosur", headline: "Lula warns Mercosur is at a 'red line'", summary: "Leaders clashed in Montevideo over solo trade deals; Milei takes the presidency.", chip: "CONFIRMED" },
  { n: 13, scene: "chess", headline: "Game 9 drawn; Sindarov leads 5.5–3.5", summary: "Gukesh gambled on the Modern Defence; five games left, first to 7.5 wins.", chip: "CONFIRMED" },
  { n: 14, scene: "riyadh", headline: "Saudis down Houthi missile over Riyadh", summary: "Air defences destroyed a cruise missile early Friday, the second night running.", chip: "OFFICIAL" },
  { n: 15, scene: "sydney", headline: "Sydney swelters past 40°C; fire bans", summary: "The airport hit 41.7°C as total fire bans covered Greater Sydney in a big heatwave.", chip: "OFFICIAL" },
];

interface ListItem { n: number; text: string; chip: ChipKind }
const LIST: ListItem[] = [
  { n: 16, text: "Woolworths misled shoppers on 'Prices Dropped'; hackers hit 14m records", chip: "OFFICIAL" },
  { n: 17, text: "Trump breaks ground on TSMC fab No. 5; new $100bn figure disputed", chip: "CONFIRMED" },
  { n: 18, text: "Canada adds 24,000 jobs; jobless rate falls to 6.4%", chip: "OFFICIAL" },
  { n: 19, text: "40 nations in Paris agree tougher shadow-fleet crackdown", chip: "CONFIRMED" },
  { n: 20, text: "Gonzalez returns to Caracas after 27 months away (landed Thu, reported Fri)", chip: "CONFIRMED" },
  { n: 21, text: "India Navy Day: warships and jets show off Vizag", chip: "OFFICIAL" },
  { n: 22, text: "Gambia votes tomorrow; Barrow seeks a third term", chip: "TODAY" },
  { n: 23, text: "Yoon's drone-case term cut from 30 to 23 years on appeal", chip: "OFFICIAL" },
  { n: 24, text: "Falcon 9 launches MDA's CHORUS radar satellites", chip: "CONFIRMED" },
  { n: 25, text: "Hanukkah begins at sundown; first candle lit", chip: "CONFIRMED" },
  { n: 26, text: "Kampala bids farewell to music star Jose Chameleone, 47", chip: "CONFIRMED" },
  { n: 27, text: "COSAFA U-17 opens in Maputo; Zambia girls chase 3rd straight title", chip: "CONFIRMED" },
  { n: 28, text: "Brazil top court opens Dosimetry Law review; 3–0 so far to uphold", chip: "CONFIRMED" },
  { n: 29, text: "E3 advisers due to meet Rubio at the White House", chip: "TODAY" },
  { n: 30, text: "Storm warnings for eight provinces in South Africa", chip: "OFFICIAL" },
  { n: 31, text: "UN condemns drone strike on Nyala aid guesthouse", chip: "CONFIRMED" },
  { n: 32, text: "Nasdaq slides 2.37% as Nvidia sinks 7.8%", chip: "CONFIRMED" },
  { n: 33, text: "Bitcoin crashes below $50,000, to $42,000", chip: "CONFIRMED" },
  { n: 34, text: "South Korea fines 15 foreign airlines over hidden fares", chip: "OFFICIAL" },
  { n: 35, text: "Bangladesh presses India on Ganga treaty; Delhi replies", chip: "CONFIRMED" },
];

const STATS: [string, string][] = [
  ["62", "DEAD IN PAPUA UNREST"],
  ["6.00%", "INDIA REPO RATE"],
  ["−6,000", "US PAYROLLS, NOV"],
  ["−5.01%", "KOSPI IN SEOUL"],
  ["$42,000", "BITCOIN LOW"],
  ["5.5–3.5", "SINDAROV LEADS"],
];

const UTC_BEATS: [string, string][] = [
  ["04:30", "Mumbai — RBI hikes to 6.00%"],
  ["07:55", "Cape Canaveral — Falcon 9 lifts off with CHORUS"],
  ["13:30", "Washington — US payrolls fall 6,000"],
  ["14:00", "Geneva — Chess Game 9 drawn"],
  ["14:30", "Greenbelt — Bolton sentenced"],
  ["Sundown", "Hanukkah's first candle lit"],
];

// [story number, lon, lat, display offset dx, dy]
const PINS: [number, number, number, number, number][] = [
  [1, 30.52, 50.45, 0, 0],
  [2, 72.88, 19.08, 0, 0],
  [3, 56.24, 26.18, 0, 0],
  [4, 138.96, -4.10, 0, 0],
  [5, 124.40, 40.10, 0, 0],
  [6, -77.04, 38.91, 0, 0],
  [7, 126.98, 37.57, 16, 6],
  [8, -76.88, 38.99, 14, -12],
  [9, 43.33, 54.93, 8, -10],
  [10, 121.02, 14.54, 0, 0],
  [11, 12.50, 41.90, 12, 10],
  [12, -56.16, -34.90, 0, 0],
  [13, 6.14, 46.20, 0, 0],
  [14, 46.68, 24.71, -12, 10],
  [15, 151.21, -33.87, 0, 0],
];

// ---------- layout ----------
const X0 = 54;
const X1 = 1016;
const CW = X1 - X0;

function drawBadge(cv: Canvas, n: number, cx: number, cy: number, r: number, size: number): void {
  cv.circle(cx, cy, r, C.red);
  cv.ring(cx, cy, r, rgb("#FFFFFF"));
  drawTextCentered(cv, String(n), cx, cy + size * 0.36, FONTS["sans-bold"], size, rgb("#FFFFFF"));
}

function main(): void {
  loadFont("sans");
  loadFont("sans-bold");
  loadFont("serif-bold");
  const sans = FONTS["sans"];
  const bold = FONTS["sans-bold"];
  const serif = FONTS["serif-bold"];

  const cv = new Canvas();
  cv.fill(C.paper);

  // ----- left rail -----
  cv.rect(0, 0, 46, H, C.teal);
  const railLetters = "FRIDAY";
  for (let i = 0; i < railLetters.length; i++) {
    drawTextCentered(cv, railLetters[i], 23, 62 + i * 34, serif, 28, rgb("#FBF3E2"));
  }
  cv.rect(10, 290, 26, 2, C.gold);
  drawTextCentered(cv, "4", 23, 326, serif, 30, rgb("#FBF3E2"));
  drawTextCentered(cv, "DEC", 23, 348, bold, 14, C.goldSoft);
  drawTextCentered(cv, "35", 23, 396, serif, 22, rgb("#FBF3E2"));
  drawTextCentered(cv, "STORIES", 23, 412, bold, 9, C.goldSoft);
  drawTextCentered(cv, "6", 23, 452, serif, 22, rgb("#FBF3E2"));
  drawTextCentered(cv, "CONTINENTS", 23, 466, bold, 7, C.goldSoft);

  // ----- masthead -----
  drawText(cv, "THE WORLD IN ONE DAY", X0, 28, bold, 13, C.gold);
  drawText(cv, "35 STORIES · 6 CONTINENTS · ALL TIMES UTC", X1 - textWidth("35 STORIES · 6 CONTINENTS · ALL TIMES UTC", bold, 10), 26, bold, 10, C.teal);
  drawText(cv, "FRIDAY 4 DECEMBER 2026", X0, 68, serif, 40, C.teal);
  drawText(cv, "Kyiv mourns · India hikes to 6.00% · Iran claims three tankers hit in Hormuz", X0, 90, sans, 12, C.muted);
  cv.rect(X0, 100, CW, 2, C.gold);
  cv.rect(X0, 103, CW, 1, C.teal);

  // ----- stat strip: label column + 6 stat columns -----
  cv.rect(X0, 110, CW, 52, C.cream);
  cv.frame(X0, 110, CW, 52, C.border);
  cv.rect(X0, 110, 104, 52, C.teal);
  drawText(cv, "FRIDAY IN", X0 + 10, 132, bold, 10, rgb("#FBF3E2"));
  drawText(cv, "NUMBERS", X0 + 10, 148, bold, 10, C.goldSoft);
  const statX0 = X0 + 104;
  const colW = (CW - 104) / 6;
  for (let i = 0; i < STATS.length; i++) {
    const cx = statX0 + colW * (i + 0.5);
    if (i > 0) cv.rect(statX0 + colW * i, 118, 1, 36, C.border);
    drawTextCentered(cv, STATS[i][0], cx, 140, serif, 21, rgb("#9A7414"));
    drawTextCentered(cv, STATS[i][1], cx, 154, bold, 8, C.muted);
  }

  // ----- heroes -----
  const heroY = 168;
  const heroH = 220;
  const heroW = 315;
  for (let i = 0; i < HEROES.length; i++) {
    const h = HEROES[i];
    const x = X0 + i * (heroW + 8);
    const y = heroY;
    cv.rect(x, y, heroW, heroH, C.cream);
    cv.frame(x, y, heroW, heroH, C.border);
    drawScene(cv, h.scene, x + 1, y + 1, heroW - 2, 76);
    drawBadge(cv, h.n, x + 22, y + 22, 13, 13);
    const chw = chipWidth(h.chip, 8);
    drawChip(cv, h.chip, x + heroW - chw - 8, y + 9, 8);
    drawText(cv, h.kicker, x + 10, y + 92, bold, 9, C.teal);
    const head = wrapText(h.headline, bold, 15, heroW - 20, 2);
    head.forEach((ln, li) => drawText(cv, ln, x + 10, y + 110 + li * 18, bold, 15, C.ink));
    const sum = wrapText(h.summary, sans, 10.5, heroW - 20, 3);
    sum.forEach((ln, li) => drawText(cv, ln, x + 10, y + 145 + li * 13, sans, 10.5, C.ink));
    cv.rect(x + 10, y + 178, heroW - 20, 26, C.orangeSoft);
    const sw = wrapText("SO WHAT: " + h.soWhat, sans, 9.5, heroW - 28, 2);
    sw.forEach((ln, li) => drawText(cv, ln, x + 14, y + 188 + li * 11, sans, 9.5, rgb("#7A3A1A")));
    drawText(cv, h.source, x + 10, y + 216, sans, 8, C.muted);
  }

  // ----- mediums (6 cols x 2 rows) -----
  const medW = 153;
  const medH = 102;
  const medGap = 8;
  for (let i = 0; i < MEDIUMS.length; i++) {
    const m = MEDIUMS[i];
    const col = i % 6;
    const row = Math.floor(i / 6);
    const x = X0 + col * (medW + medGap);
    const y = 394 + row * (medH + medGap);
    cv.rect(x, y, medW, medH, C.cream);
    cv.frame(x, y, medW, medH, C.border);
    drawScene(cv, m.scene, x + 1, y + 1, medW - 2, 24);
    drawBadge(cv, m.n, x + 13, y + 13, 8, 8);
    const head = wrapText(m.headline, bold, 10.5, medW - 12, 2);
    head.forEach((ln, li) => drawText(cv, ln, x + 6, y + 40 + li * 12, bold, 10.5, C.ink));
    const sum = wrapText(m.summary, sans, 9, medW - 12, 3);
    sum.forEach((ln, li) => drawText(cv, ln, x + 6, y + 63 + li * 11, sans, 9, C.ink));
    drawChip(cv, m.chip, x + 6, y + medH - 14, 7);
  }

  // ----- map band -----
  const mapX = X0;
  const mapY = 632;
  const mapW = 646;
  const mapH = 164;
  drawText(cv, "WHERE IT HAPPENED — 15 STORIES PINNED", X0, 626, bold, 10, C.teal);
  cv.rect(mapX, mapY, mapW, mapH, rgb("#EAF1EC"));
  cv.frame(mapX, mapY, mapW, mapH, C.border);
  const mapData = JSON.parse(fs.readFileSync(path.join(ROOT, "map.json"), "utf8")) as { rings: [number, number][][] };
  const toXY = (lon: number, lat: number): [number, number] => [
    mapX + ((lon + 180) / 360) * mapW,
    mapY + ((84 - lat) / 142) * mapH,
  ];
  for (const ring of mapData.rings) {
    const pts = ring.map(([lo, la]) => toXY(lo, la));
    cv.polygon(pts, rgb("#93B8A9"));
  }
  for (const [n, lon, lat, dx, dy] of PINS) {
    const [px, py] = toXY(lon, lat);
    const cx = px + dx;
    const cy = py + dy;
    if (dx !== 0 || dy !== 0) cv.line(px, py, cx, cy, C.red, 1);
    drawBadge(cv, n, cx, cy, 8, 9);
  }

  // ----- UTC panel -----
  const utcX = 708;
  const utcW = X1 - utcX;
  cv.rect(utcX, mapY, utcW, mapH, rgb("#E4EFEA"));
  cv.frame(utcX, mapY, utcW, mapH, C.border);
  cv.rect(utcX, mapY, utcW, 22, C.teal);
  drawText(cv, "THE DAY IN UTC", utcX + 10, mapY + 15, bold, 10, rgb("#FBF3E2"));
  for (let i = 0; i < UTC_BEATS.length; i++) {
    const y = mapY + 36 + i * 22;
    drawText(cv, UTC_BEATS[i][0], utcX + 10, y, bold, 9.5, C.orange);
    drawText(cv, UTC_BEATS[i][1], utcX + 62, y, sans, 9.5, C.ink);
  }

  // ----- ALSO ON FRIDAY list -----
  drawText(cv, "ALSO ON FRIDAY — 20 MORE STORIES", X0, 820, bold, 10, C.teal);
  const listTop = 826;
  const rowH = 14;
  for (let i = 0; i < LIST.length; i++) {
    const it = LIST[i];
    const col = i < 10 ? 0 : 1;
    const row = i % 10;
    const x = X0 + col * 481;
    const y = listTop + row * rowH;
    drawText(cv, String(it.n), x, y + 11, bold, 10, C.red);
    const chw = chipWidth(it.chip, 7);
    const textMax = 481 - 24 - chw - 8;
    const lines = wrapText(it.text, sans, 9.5, textMax, 1);
    drawText(cv, lines[0], x + 24, y + 11, sans, 9.5, C.ink);
    drawChip(cv, it.chip, x + 481 - chw, y + 1, 7);
    if (row < 9) cv.rect(x, y + 13, 473, 1, rgb("#EFE6CF"));
  }

  // ----- date check -----
  cv.rect(X0, 970, CW, 32, rgb("#E4EFEA"));
  cv.frame(X0, 970, CW, 32, C.teal);
  drawText(cv, "DATE CHECK — LEFT OUT BECAUSE THEY ARE NOT 4 DECEMBER:", X0 + 8, 983, bold, 9.5, C.teal);
  drawText(cv, "England flu (published 3 Dec) · Europe EUR 112bn study (3 Dec) · Nigeria Borno IED (2 Dec) · 'kaitiakitanga' award (July 2026) · Falcon 9 NROL-132 (postponed to 5 Dec) · Monash IVF breach (earlier in the week)", X0 + 8, 996, sans, 9, C.ink);

  // ----- footer -----
  drawText(cv, "CONFIRMED = 2+ outlets · OFFICIAL = government or court · CLAIM = unverified · TODAY = scheduled", X0, 1015, sans, 8, C.muted);
  drawText(cv, "Drawings are illustrations, not photographs.", X1 - textWidth("Drawings are illustrations, not photographs.", sans, 8), 1015, sans, 8, C.muted);

  // ----- write -----
  const outDir = process.env["MAKEFUN_OUTPUT_DIR"] || path.join(ROOT, "out");
  fs.mkdirSync(outDir, { recursive: true });
  const png = encodePNG(cv.buf, W, H);
  fs.writeFileSync(path.join(outDir, "entry.png"), png);
  console.log(`wrote ${path.join(outDir, "entry.png")} ${png.length} bytes`);
}

main();
