// Builds the Limpid.Ink brand kit: wordmark, icon, banners and social card as self-contained SVG (all
// text outlined), plus PNG/ICO rasters. Every colour comes from the site's existing design tokens.
const fs = require("fs");
const path = require("path");
// sharp comes from the project itself (scripts/brand has no copy of its native binary).
const sharp = require(require.resolve("sharp", { paths: [path.resolve(__dirname, "../..")] }));
const { setText, metrics } = require("./glyphs.cjs");

const out = process.argv[2] ?? path.join(__dirname, "out");
fs.mkdirSync(out, { recursive: true });

// Palette: the site's tokens, plus one dark pairing for dark backgrounds (README dark mode).
const C = {
  paper: "#ffffff", surround: "#e6e6e6", ink: "#292925", muted: "#77766e", line: "#d9d7cf", wash: "#f6f5f1",
  blue: "#1d4ed8",
  night: "#1c1c1a", nightPaper: "#262624", nightInk: "#ecebe6", nightMuted: "#a3a29a", nightLine: "#3d3c38", nightBlue: "#7aa2ff"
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
  const tracking = -size * 0.012;
  const left = setText("Limpid", { family: "gelasio", size, x, y, tracking });
  const r = size * 0.08;                        // round part of the drop
  const space = size * 0.085;                   // ink-to-ink gap on each side
  const dEdge = left.boxes[left.boxes.length - 1].maxX;
  const cx = dEdge + space + r, cy = y - r - size * 0.004;
  const probe = setText("Ink", { family: "gelasio", size, x: 0, y, tracking });
  const iStart = cx + r + space - probe.boxes[0].minX;
  const right = setText("Ink", { family: "gelasio", size, x: iStart, y, tracking });
  const markup = `<path fill="${ink}" d="${left.d}${right.d}"/>${drop(cx, cy, r, accent)}`;
  const m = metrics("gelasio", 400, size);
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

// ---------- Icon: a sheet of paper on the grey surround, a serif L, and the drop ----------
function icon(size, { rounded = true } = {}) {
  const s = size, radius = rounded ? s * 0.22 : 0;
  const sheet = { x: s * 0.2, y: s * 0.14, w: s * 0.6, h: s * 0.72 };
  const glyphSize = s * 0.62;
  const L = setText("L", { family: "gelasio", size: glyphSize, x: 0, y: 0 });
  const box = L.boxes[0];
  const r = s * 0.052;
  // Optically centre "L + drop" on the sheet.
  const groupWidth = (box.maxX - box.minX) + r * 2.6;
  const lx = sheet.x + (sheet.w - groupWidth) / 2 - box.minX;
  const capHeight = metrics("gelasio", 400, glyphSize).cap;
  const baseline = sheet.y + sheet.h / 2 + capHeight / 2;
  const placed = setText("L", { family: "gelasio", size: glyphSize, x: lx, y: baseline });
  const dropX = placed.boxes[0].maxX + r * 1.45, dropY = baseline - r;
  return `<rect width="${s}" height="${s}" rx="${radius}" fill="${C.surround}"/>`
    + `<rect x="${sheet.x}" y="${sheet.y}" width="${sheet.w}" height="${sheet.h}" rx="${s * 0.012}" fill="${C.paper}"/>`
    + `<rect x="${sheet.x}" y="${sheet.y + sheet.h - s * 0.006}" width="${sheet.w}" height="${s * 0.006}" fill="${C.line}"/>`
    + `<path fill="${C.ink}" d="${placed.d}"/>${drop(dropX, dropY, r, C.blue)}`;
}
write("icon.svg", svg(512, 512, icon(512), "Limpid.Ink"));
// Small sizes (favicon): a heavier L that fills the square, on paper with a thin ink frame so it
// holds up on both light and dark browser tabs. The drop is enlarged to stay visible at 16 px.
function smallIcon(s) {
  const glyphSize = s * 1.02;
  const L = setText("L", { family: "gelasio", weight: 700, size: glyphSize, x: 0, y: 0 });
  const box = L.boxes[0], r = s * 0.11;
  const groupWidth = (box.maxX - box.minX) + r * 2.5;
  const lx = (s - groupWidth) / 2 - box.minX;
  const baseline = s / 2 + metrics("gelasio", 700, glyphSize).cap / 2;
  const placed = setText("L", { family: "gelasio", weight: 700, size: glyphSize, x: lx, y: baseline });
  return `<rect width="${s}" height="${s}" rx="${s * 0.18}" fill="${C.paper}"/>`
    + `<rect x="${s * 0.03}" y="${s * 0.03}" width="${s * 0.94}" height="${s * 0.94}" rx="${s * 0.16}" fill="none" stroke="${C.line}" stroke-width="${s * 0.04}"/>`
    + `<path fill="${C.ink}" d="${placed.d}"/>${drop(placed.boxes[0].maxX + r * 1.35, baseline - r, r, C.blue)}`;
}
write("icon-small.svg", svg(64, 64, smallIcon(64), "Limpid.Ink"));

// ---------- Banner: a sheet of paper on the surround, like a page of the site ----------
function banner({ dark }) {
  const W = 1280, H = 360;
  const bg = dark ? C.night : C.surround, paper = dark ? C.nightPaper : C.paper;
  const ink = dark ? C.nightInk : C.ink, muted = dark ? C.nightMuted : C.muted, line = dark ? C.nightLine : C.line, accent = dark ? C.nightBlue : C.blue;
  // The sheet runs off the bottom edge, like the top of a page.
  const sheet = { x: 200, y: 40, w: W - 400 };
  const pad = 64;
  // Masthead row, as on the site: wordmark left, the four real sections right, hairline under it.
  const mark = wordmark({ size: 60, x: sheet.x + pad, y: sheet.y + 104, ink, accent });
  const nav = ["首页", "归档", "小记", "关于"];
  let navX = sheet.x + sheet.w - pad; const navParts = [];
  for (const label of [...nav].reverse()) { const t = setText(label, { family: "sansSC", size: 15, x: 0, y: 0 }); navX -= t.width; navParts.push(setText(label, { family: "sansSC", size: 15, x: navX, y: sheet.y + 100 }).d); navX -= 26; }
  const rule = sheet.y + 132;
  const tagline = setText("至清的博客", { family: "serifSC", size: 28, x: sheet.x + pad, y: rule + 74 });
  const line2 = setText("长一点的文字放进文章，短一点的想法留在小记。", { family: "serifSC", size: 18, x: sheet.x + pad, y: rule + 116 });
  const meta = setText("Markdown · SQLite · Next.js", { family: "sans", size: 13, x: 0, y: 0, tracking: 0.6 });
  const metaPlaced = setText("Markdown · SQLite · Next.js", { family: "sans", size: 13, x: sheet.x + sheet.w - pad - meta.width, y: rule + 116, tracking: 0.6 });
  return svg(W, H, `<rect width="${W}" height="${H}" fill="${bg}"/>`
    + `<rect x="${sheet.x}" y="${sheet.y}" width="${sheet.w}" height="${H - sheet.y}" fill="${paper}"/>`
    + mark.markup
    + `<path fill="${muted}" d="${navParts.join("")}"/>`
    + `<rect x="${sheet.x + pad}" y="${rule}" width="${sheet.w - pad * 2}" height="1" fill="${line}"/>`
    + `<path fill="${ink}" d="${tagline.d}"/><path fill="${muted}" d="${line2.d}"/><path fill="${muted}" d="${metaPlaced.d}"/>`, "Limpid.Ink · 至清的博客");
}
write("banner.svg", banner({ dark: false }));
write("banner-dark.svg", banner({ dark: true }));

// ---------- Social card (1200×630): the same page, larger type ----------
function socialCard() {
  const W = 1200, H = 630;
  const sheet = { x: 120, y: 60, w: W - 240, h: H - 60 };
  const pad = 80;
  // The text block is centred vertically on the visible part of the sheet, so it holds up as a thumbnail.
  const size = 96, cap = metrics("gelasio", 400, size).cap;
  const blockHeight = cap + 56 + 100 + 56;
  const top = sheet.y + (sheet.h - blockHeight) / 2;
  const mark = wordmark({ size, x: sheet.x + pad, y: top + cap, ink: C.ink, accent: C.blue });
  const rule = top + cap + 56;
  const tagline = setText("至清的博客", { family: "serifSC", size: 38, x: sheet.x + pad, y: rule + 100 });
  const line2 = setText("长一点的文字放进文章，短一点的想法留在小记。", { family: "serifSC", size: 24, x: sheet.x + pad, y: rule + 156 });
  return svg(W, H, `<rect width="${W}" height="${H}" fill="${C.surround}"/>`
    + `<rect x="${sheet.x}" y="${sheet.y}" width="${sheet.w}" height="${sheet.h + 1}" fill="${C.paper}"/>`
    + mark.markup
    + `<rect x="${sheet.x + pad}" y="${rule}" width="${sheet.w - pad * 2}" height="1" fill="${C.line}"/>`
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
