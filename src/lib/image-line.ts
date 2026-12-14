import { z } from "zod";

// Both the editor and the renderer read the same per-occurrence attributes. Keep old
// layouts intact until the author explicitly chooses an alignment or a width.
export const imageWidth = z.string().regex(/^(?:[1-9]\d?|100)%?$/).transform(value => Number.parseInt(value, 10));
export const imageAttributes = z.object({
  src: z.string().min(1),
  layout: z.enum(["normal", "portrait", "screenshot", "wide"]).default("normal"),
  align: z.enum(["left", "center", "right"]).optional(),
  width: imageWidth.optional(),
  alt: z.string().max(300).default(""),
  caption: z.string().max(500).default(""),
  source: z.string().max(500).default("")
}).strict().refine(image => image.layout === "normal" || (image.align === undefined && image.width === undefined));
export type ImageValues = z.infer<typeof imageAttributes>;
export type ImageLine = ImageValues & { syntax: "markdown" | "directive" };
export type ImageAlign = NonNullable<ImageValues["align"]>;
export const defaultPlacement = { align: "center", width: 100 } as const;

const MARKDOWN = /^!\[((?:\\.|[^\\\]])*)\]\(([^\s()]+)(?:\s+"((?:\\.|[^\\"])*)")?\)$/;
const DIRECTIVE = /^::image\{(.*)\}$/;
const ATTRIBUTE = /([A-Za-z][\w-]*)=(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`}]+))/g;
const directiveAttribute = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replace(/[\r\n]+/g, " ");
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
  const result = imageAttributes.safeParse(values);
  return result.success ? { syntax: "directive", ...result.data } : null;
}

function customPlacement(image: ImageValues) {
  return (image.align ?? defaultPlacement.align) !== defaultPlacement.align || (image.width ?? defaultPlacement.width) !== defaultPlacement.width;
}

export function formatImageDirective(image: ImageValues) {
  const placement = customPlacement(image)
    ? `align="${image.align ?? defaultPlacement.align}" width="${image.width ?? defaultPlacement.width}%"`
    : `layout="${image.layout}"`;
  return `::image{src="${directiveAttribute(image.src)}" ${placement} alt="${directiveAttribute(image.alt)}" caption="${directiveAttribute(image.caption)}" source="${directiveAttribute(image.source)}"}`;
}

/** The line for an image. Inside a gallery it is always the directive (a gallery only holds those);
 *  elsewhere an ordinary image without a source is plain Markdown, as when it was inserted. */
export function formatImageLine(image: ImageValues, inGallery = false) {
  if (!inGallery && image.layout === "normal" && !customPlacement(image) && !image.source && !/[\s()]/.test(image.src)) {
    const alt = image.alt.replace(/[\\[\]]/g, "\\$&").replace(/[\r\n]+/g, " ");
    const caption = image.caption.replaceAll("\\", "\\\\").replaceAll("\"", "\\\"").replace(/[\r\n]+/g, " ");
    return `![${alt}](${image.src}${caption ? ` "${caption}"` : ""})`;
  }
  return formatImageDirective(image);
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
