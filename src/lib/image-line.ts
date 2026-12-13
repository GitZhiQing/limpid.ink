import { directiveAttribute, type ImageLayout } from "./media";

/** One image on a line of its own, as the editor shows it: a thumbnail at the end of the line, and a
 *  popover that rewrites the line. Two spellings: plain Markdown `![描述](地址 "图注")` for an ordinary
 *  image, the `::image{…}` directive when it has a layout or a source. */
export type ImageLine = { syntax: "markdown" | "directive"; src: string; alt: string; caption: string; source: string; layout: ImageLayout };
export type ImageValues = Omit<ImageLine, "syntax">;

const MARKDOWN = /^!\[((?:\\.|[^\\\]])*)\]\(([^\s()]+)(?:\s+"((?:\\.|[^\\"])*)")?\)$/;
const DIRECTIVE = /^::image\{(.*)\}$/;
const ATTRIBUTE = /([A-Za-z][\w-]*)=(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`}]+))/g;
const layouts: readonly ImageLayout[] = ["normal", "portrait", "screenshot", "wide"];
const entities: Record<string, string> = { quot: "\"", amp: "&", lt: "<", gt: ">", apos: "'", "#39": "'" };
const decode = (value: string) => value.replace(/&(quot|amp|lt|gt|apos|#39);/g, (_, name: string) => entities[name]);
const unescape = (value: string) => value.replace(/\\(.)/g, "$1");

export function parseImageLine(text: string): ImageLine | null {
  const line = text.trim();
  const markdown = MARKDOWN.exec(line);
  if (markdown) return { syntax: "markdown", src: markdown[2], alt: unescape(markdown[1]), caption: markdown[3] === undefined ? "" : unescape(markdown[3]), source: "", layout: "normal" };
  const directive = DIRECTIVE.exec(line);
  if (!directive) return null;
  const values: Record<string, string> = {};
  for (const match of directive[1].matchAll(ATTRIBUTE)) values[match[1]] = decode(match[2] ?? match[3] ?? match[4] ?? "");
  if (!values.src) return null;
  return { syntax: "directive", src: values.src, alt: values.alt ?? "", caption: values.caption ?? "", source: values.source ?? "", layout: layouts.find(value => value === values.layout) ?? "normal" };
}

/** The line for an image. Inside a gallery it is always the directive (a gallery only holds those);
 *  elsewhere an ordinary image without a source is plain Markdown, as when it was inserted. */
export function formatImageLine(image: ImageValues, inGallery = false) {
  if (!inGallery && image.layout === "normal" && !image.source && !/[\s()]/.test(image.src)) {
    const alt = image.alt.replace(/[\\[\]]/g, "\\$&").replace(/[\r\n]+/g, " ");
    const caption = image.caption.replaceAll("\\", "\\\\").replaceAll("\"", "\\\"").replace(/[\r\n]+/g, " ");
    return `![${alt}](${image.src}${caption ? ` "${caption}"` : ""})`;
  }
  return `::image{src="${directiveAttribute(image.src)}" layout="${image.layout}" alt="${directiveAttribute(image.alt)}" caption="${directiveAttribute(image.caption)}" source="${directiveAttribute(image.source)}"}`;
}

export type Gallery = { line: number; columns: 2 | 3 };
const GALLERY = /^:::gallery(?:\{(.*)\})?\s*$/;
/** The gallery a line sits in: the nearest `:::` line above it opens a gallery (a closing `:::` or any
 *  other fence means it is not in one). `line(n)` returns line n (1-based). */
export function galleryAt(line: (number: number) => string, number: number): Gallery | null {
  for (let current = number - 1; current >= 1 && current >= number - 40; current--) {
    const text = line(current).trim();
    if (!text.startsWith(":::")) continue;
    const open = GALLERY.exec(text);
    if (!open) return null;
    return { line: current, columns: /columns\s*=\s*["']?3/.test(open[1] ?? "") ? 3 : 2 };
  }
  return null;
}
export const galleryOpening = (columns: 2 | 3) => `:::gallery{columns="${columns}"}`;
