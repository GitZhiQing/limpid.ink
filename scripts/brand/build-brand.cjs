// Builds the Limpid.Ink brand kit: wordmark, icon, banners and social card as self-contained SVG (all
// text outlined), plus PNG/ICO rasters. Every colour comes from the site's existing design tokens.
const fs = require("fs");
const path = require("path");
// sharp comes from the project itself (scripts/brand has no copy of its native binary).
const sharp = require(require.resolve("sharp", { paths: [path.resolve(__dirname, "../..")] }));
const { setText, metrics } = require("./glyphs.cjs");

const out = process.argv[2] ?? path.join(__dirname, "out");
fs.mkdirSync(out, { recursive: true });

// Palette: the site's edit-grid tokens for light and dark.
const C = {
  background: "#ffffff", surface: "#f5f5f5", ink: "#0a0a0a", muted: "#737373", secondary: "#525252", line: "#e5e5e5", blue: "#0a7aff",
  night: "#0a0a0a", nightSurface: "#141414", nightRaised: "#1c1c1c", nightInk: "#f5f5f5", nightMuted: "#a3a3a3", nightLine: "#262626", nightBlue: "#5aa5ff"
};

/**
 * The ink drop. It replaces the period of "Limpid.Ink": a round drop with a short tapered top, as a
 * nib leaves it on paper. Drawn from (cx, cy) = centre of the round part, radius r.
 */
function drop(cx, cy, r, fill) {
  const top = cy - r * 2.05;          // tip of the drop
  const k = r * 0.5523;               // circle bezier constant
  const shoulder = r * 0.72;          // where the taper meets the round body
  return `<path fill="${fill}" d="M${cx} ${top}`
    + ` C${cx + r * 0.18} ${top + r * 0.62} ${cx + r} ${cy - shoulder} ${cx + r} ${cy}`
    + ` C${cx + r} ${cy + k} ${cx + k} ${cy + r} ${cx} ${cy + r}`
    + ` C${cx - k} ${cy + r} ${cx - r} ${cy + k} ${cx - r} ${cy}`
    + ` C${cx - r} ${cy - shoulder} ${cx - r * 0.18} ${top + r * 0.62} ${cx} ${top}Z"/>`;
}

/**
 * "Limpid.Ink" with the period swapped for the drop. The drop is a little larger than a period so it
 * reads as a deliberate mark, sits on the baseline, and has equal ink-to-ink space on both sides.
 */
function wordmark({ size, x, y, ink, accent }) {
  const tracking = -size * 0.035;
  const weight = 600;
  const left = setText("Limpid", { family: "geist", weight, size, x, y, tracking });
  const r = size * 0.075;                       // round part of the drop
  const space = size * 0.075;                   // ink-to-ink gap on each side
  const dEdge = left.boxes[left.boxes.length - 1].maxX;
  const cx = dEdge + space + r, cy = y - r - size * 0.004;
  const probe = setText("Ink", { family: "geist", weight, size, x: 0, y, tracking });
  const iStart = cx + r + space - probe.boxes[0].minX;
  const right = setText("Ink", { family: "geist", weight, size, x: iStart, y, tracking });
  const markup = `<path fill="${ink}" d="${left.d}${right.d}"/>${drop(cx, cy, r, accent)}`;
  const m = metrics("geist", weight, size);
  return { markup, width: iStart + right.width - x, ascent: m.ascent, cap: m.cap, descent: m.descent };
}

const svg = (w, h, body, title) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${title}"><title>${title}</title>${body}</svg>\n`;
const write = (name, content) => { fs.writeFileSync(path.join(out, name), content); return path.join(out, name); };

// ---------- Wordmark (transparent background), light and dark ----------
for (const [name, ink, accent] of [["wordmark.svg", C.ink, C.blue], ["wordmark-dark.svg", C.nightInk, C.nightBlue]]) {
  const size = 96, pad = 8;
  const probe = wordmark({ size, x: pad, y: 0, ink, accent });
  const height = Math.ceil(probe.cap + size * 0.28 + pad * 2);
  const mark = wordmark({ size, x: pad, y: Math.round(pad + probe.cap + size * 0.02), ink, accent });
  write(name, svg(Math.ceil(mark.width + pad * 2), height, mark.markup, "Limpid.Ink"));
}

// ---------- Icon: an ink square, a white sans L and the blue drop ----------
function icon(size) {
  const s = size, glyphSize = s * 0.66, weight = 600;
  const L = setText("L", { family: "geist", weight, size: glyphSize, x: 0, y: 0 });
  const box = L.boxes[0], r = s * 0.062;
  const groupWidth = (box.maxX - box.minX) + r * 2.7;
  const lx = (s - groupWidth) / 2 - box.minX;
  const baseline = s / 2 + metrics("geist", weight, glyphSize).cap / 2;
  const placed = setText("L", { family: "geist", weight, size: glyphSize, x: lx, y: baseline });
  return `<rect width="${s}" height="${s}" fill="${C.ink}"/>`
    + `<path fill="${C.nightInk}" d="${placed.d}"/>${drop(placed.boxes[0].maxX + r * 1.55, baseline - r, r, C.nightBlue)}`;
}
write("icon.svg", svg(512, 512, icon(512), "Limpid.Ink"));
// Small sizes (favicon): a heavier L that fills the square; the drop is enlarged to stay visible at 16 px.
function smallIcon(s) {
  const glyphSize = s * 0.9, weight = 700;
  const L = setText("L", { family: "geist", weight, size: glyphSize, x: 0, y: 0 });
  const box = L.boxes[0], r = s * 0.105;
  const groupWidth = (box.maxX - box.minX) + r * 2.4;
  const lx = (s - groupWidth) / 2 - box.minX;
  const baseline = s / 2 + metrics("geist", weight, glyphSize).cap / 2;
  const placed = setText("L", { family: "geist", weight, size: glyphSize, x: lx, y: baseline });
  return `<rect width="${s}" height="${s}" fill="${C.ink}"/>`
    + `<path fill="${C.nightInk}" d="${placed.d}"/>${drop(placed.boxes[0].maxX + r * 1.4, baseline - r, r, C.nightBlue)}`;
}
write("icon-small.svg", svg(64, 64, smallIcon(64), "Limpid.Ink"));

// ---------- Banner: full-bleed edit grid, not a sheet on a desk ----------
function banner({ dark }) {
  const W = 1280, H = 360, pad = 64;
  const bg = dark ? C.night : C.background;
  const ink = dark ? C.nightInk : C.ink, muted = dark ? C.nightMuted : C.muted, line = dark ? C.nightLine : C.line, accent = dark ? C.nightBlue : C.blue;
  const mark = wordmark({ size: 56, x: pad, y: 112, ink, accent });
  const nav = ["首页", "归档", "小记", "关于"];
  let navX = W - pad; const navParts = [];
  for (const label of [...nav].reverse()) { const t = setText(label, { family: "sansSC", weight: 500, size: 15, x: 0, y: 0 }); navX -= t.width; navParts.push(setText(label, { family: "sansSC", weight: 500, size: 15, x: navX, y: 108 }).d); navX -= 30; }
  const rule = 152;
  const tagline = setText("至清的博客", { family: "sansSC", weight: 600, size: 44, x: pad, y: rule + 92 });
  const line2 = setText("问渠那得清如许？为有源头活水来。", { family: "sansSC", size: 20, x: pad, y: rule + 136 });
  const meta = setText("Markdown · SQLite · Next.js", { family: "sans", weight: 500, size: 13, x: 0, y: 0, tracking: 0.6 });
  const metaPlaced = setText("Markdown · SQLite · Next.js", { family: "sans", weight: 500, size: 13, x: W - pad - meta.width, y: rule + 136, tracking: 0.6 });
  return svg(W, H, `<rect width="${W}" height="${H}" fill="${bg}"/>`
    + mark.markup
    + `<path fill="${muted}" d="${navParts.join("")}"/>`
    + `<rect x="${pad}" y="${rule}" width="${W - pad * 2}" height="1" fill="${line}"/>`
    + `<path fill="${ink}" d="${tagline.d}"/><path fill="${muted}" d="${line2.d}"/><path fill="${muted}" d="${metaPlaced.d}"/>`, "Limpid.Ink · 至清的博客");
}
write("banner.svg", banner({ dark: false }));
write("banner-dark.svg", banner({ dark: true }));

// ---------- Social card (1200×630): the same edit grid, larger type ----------
function socialCard() {
  const W = 1200, H = 630, pad = 80;
  const size = 92, cap = metrics("geist", 600, size).cap;
  const blockHeight = cap + 56 + 108 + 60;
  const top = (H - blockHeight) / 2;
  const mark = wordmark({ size, x: pad, y: top + cap, ink: C.ink, accent: C.blue });
  const rule = top + cap + 56;
  const tagline = setText("至清的博客", { family: "sansSC", weight: 600, size: 42, x: pad, y: rule + 104 });
  const line2 = setText("问渠那得清如许？为有源头活水来。", { family: "sansSC", size: 24, x: pad, y: rule + 158 });
  return svg(W, H, `<rect width="${W}" height="${H}" fill="${C.background}"/>`
    + mark.markup
    + `<rect x="${pad}" y="${rule}" width="${W - pad * 2}" height="1" fill="${C.line}"/>`
    + `<path fill="${C.ink}" d="${tagline.d}"/><path fill="${C.muted}" d="${line2.d}"/>`, "Limpid.Ink · 至清的博客");
}
write("social-card.svg", socialCard());

// ---------- Rasters ----------
(async () => {
  const png = async (source, name, width) => sharp(Buffer.from(fs.readFileSync(path.join(out, source))), { density: 300 }).resize({ width }).png({ compressionLevel: 9 }).toFile(path.join(out, name));
  await png("icon.svg", "icon-512.png", 512);
  await png("icon.svg", "apple-icon.png", 180);
  await png("social-card.svg", "social-card.png", 1200);
  await png("banner.svg", "banner.png", 1280);
  // favicon.ico: 16, 32 and 48 px PNG frames from the small icon.
  const frames = await Promise.all([16, 32, 48].map(size => sharp(Buffer.from(fs.readFileSync(path.join(out, "icon-small.svg"))), { density: 600 }).resize(size, size).png().toBuffer()));
  const header = Buffer.alloc(6); header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(frames.length, 4);
  let offset = 6 + 16 * frames.length; const entries = [];
  frames.forEach((frame, index) => { const size = [16, 32, 48][index]; const entry = Buffer.alloc(16); entry.writeUInt8(size, 0); entry.writeUInt8(size, 1); entry.writeUInt8(0, 2); entry.writeUInt8(0, 3); entry.writeUInt16LE(1, 4); entry.writeUInt16LE(32, 6); entry.writeUInt32LE(frame.length, 8); entry.writeUInt32LE(offset, 12); offset += frame.length; entries.push(entry); });
  fs.writeFileSync(path.join(out, "favicon.ico"), Buffer.concat([header, ...entries, ...frames]));
  for (const name of fs.readdirSync(out)) console.log(name.padEnd(22), fs.statSync(path.join(out, name)).size, "bytes");
})().catch(error => { console.error(error); process.exit(1); });
