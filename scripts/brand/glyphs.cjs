// Text → SVG path data, using OFL fonts from @fontsource. Brand files therefore render identically
// everywhere (GitHub, browsers, image viewers) without loading any font.
const fs = require("fs");
const path = require("path");
const fontkit = require("fontkit");

const files = path.join(__dirname, "node_modules/@fontsource");
const cache = new Map();
const open = file => { if (!cache.has(file)) cache.set(file, fontkit.openSync(file)); return cache.get(file); };

/** Which @fontsource subset file covers a code point, for the CJK families split into ~100 slices. */
function subsetFile(family, weight, cp) {
  const ranges = JSON.parse(fs.readFileSync(path.join(files, family, "unicode.json"), "utf8"));
  for (const [key, list] of Object.entries(ranges)) {
    for (const part of list.split(",")) {
      const [a, b] = part.trim().replace(/^U\+/i, "").split("-").map(value => parseInt(value, 16));
      if (cp >= a && cp <= (b ?? a)) {
        const name = key.replace(/^\[(\d+)\]$/, "$1");
        return path.join(files, family, "files", `${family}-${name}-${weight}-normal.woff2`);
      }
    }
  }
  throw new Error(`${family} has no glyph for U+${cp.toString(16)}`);
}

const latin = (family, weight) => path.join(files, family, "files", `${family}-latin-${weight}-normal.woff2`);
const families = {
  gelasio: weight => () => latin("gelasio", weight),
  serifSC: weight => cp => subsetFile("noto-serif-sc", weight, cp),
  sansSC: weight => cp => subsetFile("noto-sans-sc", weight, cp),
  sans: weight => cp => cp < 0x250 ? latin("noto-sans", weight) : subsetFile("noto-sans-sc", weight, cp),
  mono: weight => () => latin("noto-sans-mono", weight)
};

/**
 * Lay out `text` at `size` px with its baseline at (x, y). Returns the SVG path data, the advance
 * width, and per-character boxes (used to swap the period for the ink drop). Latin text is shaped as
 * one run so kerning applies; CJK characters are placed one by one from their own subset files.
 */
function setText(text, { family, weight = 400, size, x = 0, y = 0, tracking = 0 }) {
  const pick = families[family](weight);
  let cursor = x; const parts = []; const boxes = [];
  const chars = [...text];
  let index = 0;
  while (index < chars.length) {
    const file = pick(chars[index].codePointAt(0));
    let end = index + 1;
    while (end < chars.length && pick(chars[end].codePointAt(0)) === file) end++;
    const font = open(file), scale = size / font.unitsPerEm;
    const run = font.layout(chars.slice(index, end).join(""));
    run.glyphs.forEach((glyph, glyphIndex) => {
      const position = run.positions[glyphIndex];
      const gx = cursor + position.xOffset * scale, gy = y - position.yOffset * scale;
      const outline = glyph.path.scale(scale, -scale).translate(gx, gy).toSVG();
      if (outline) parts.push(outline);
      const bbox = glyph.bbox;
      boxes.push({ char: chars[index + glyphIndex], x: gx, advance: position.xAdvance * scale, minX: gx + bbox.minX * scale, maxX: gx + bbox.maxX * scale, minY: gy - bbox.maxY * scale, maxY: gy - bbox.minY * scale });
      cursor += position.xAdvance * scale + tracking;
    });
    index = end;
  }
  return { d: parts.join(""), width: cursor - x - tracking, boxes };
}

/** Font metrics in px for a family at a size (cap height and x-height drive optical alignment). */
function metrics(family, weight, size, sample = "H") {
  const font = open(families[family](weight)(sample.codePointAt(0))), scale = size / font.unitsPerEm;
  return { cap: font.capHeight * scale, xHeight: font.xHeight * scale, ascent: font.ascent * scale, descent: -font.descent * scale };
}

module.exports = { setText, metrics };
