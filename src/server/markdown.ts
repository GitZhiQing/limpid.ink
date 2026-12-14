import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { unified } from "unified";
import remarkRehype from "remark-rehype";
import rehypeKatex from "rehype-katex";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import { createHighlighter } from "shiki";
import { visit, SKIP } from "unist-util-visit";
import { toString as mdastToString } from "mdast-util-to-string";
import type { Element, Root } from "hast";
import type { Parent as MarkdownParent, Root as MarkdownRoot } from "mdast";
import { defaultSettings, type LineBreaks } from "@/lib/management";
import { AppError } from "./errors";
import { markdownParser, validateImageSyntax, documentMediaIds, directiveAttributes, localMediaId } from "./image-syntax";
import { imageRecordMap, assertMediaReady } from "./media";
import { getDatabase, type DatabaseContext } from "./db";
import { mediaUrl } from "@/lib/media";
import { defaultPlacement } from "@/lib/image-line";

const MARKDOWN_BYTE_LIMIT = 256 * 1024;

export function validateMarkdown(source: string) {
  if (Buffer.byteLength(source, "utf8") > MARKDOWN_BYTE_LIMIT) throw new AppError(413, "MARKDOWN_TOO_LARGE", "Markdown 正文最多 256KiB。");
  if (source.split("\n").some(line => line.length > 20000)) throw new AppError(413, "MARKDOWN_LINE_TOO_LONG", "单行内容过长，请拆分后再试。");
  const tree = markdownParser.parse(source);
  validateImageSyntax(tree);
  let nodes = 0;
  let math = 0;
  visit(tree, node => {
    nodes++;
    if (node.type === "math" || node.type === "inlineMath") {
      math++;
      if ("value" in node && String(node.value).length > 10000) throw new AppError(413, "FORMULA_TOO_LARGE", "单个公式过长。");
    }
    if (nodes > 25000 || math > 100) throw new AppError(413, "MARKDOWN_TOO_COMPLEX", "正文结构或公式数量超出限制。");
  });
  return tree;
}

export function searchText(source: string) { return mdastToString(validateMarkdown(source)); }
function sourceHash(source: string) { return createHash("sha256").update(source).digest("hex"); }

let highlighter: ReturnType<typeof createHighlighter> | undefined;
function getHighlighter() {
  highlighter ??= createHighlighter({ themes: ["github-light"], langs: ["typescript", "javascript", "json", "bash", "css", "html", "markdown", "python", "sql"] });
  return highlighter;
}

function codePlugin() {
  return async (tree: Root) => {
    const highlight = await getHighlighter();
    let blocks = 0;
    visit(tree, "element", (node, index, parent) => {
      if (node.tagName !== "pre" || !parent || index === undefined) return;
      const code = node.children.find(child => child.type === "element" && child.tagName === "code") as Element | undefined;
      if (!code) return;
      const classes = Array.isArray(code.properties.className) ? code.properties.className.map(String) : [];
      // remark-math represents display formulas as code nodes; leave them for KaTeX.
      if (classes.some(name => name === "language-math" || name.startsWith("math-"))) return SKIP;
      if (++blocks > 100) throw new AppError(413, "TOO_MANY_CODE_BLOCKS", "代码块数量超出限制。");
      const label = (classes.find(name => name.startsWith("language-"))?.slice(9) ?? "text").slice(0, 50);
      const language = highlight.getLoadedLanguages().includes(label) ? label : "text";
      const text = code.children.map(child => child.type === "text" ? child.value : "").join("").replace(/\n$/, "");
      const highlighted = highlight.codeToHast(text, { lang: language, theme: "github-light" });
      visit(highlighted, "element", element => {
        const value = element.properties.class;
        if (typeof value === "string") {
          element.properties.className = value.split(/\s+/).filter(Boolean);
          delete element.properties.class;
        }
      });
      const pre = highlighted.children.find(child => child.type === "element" && child.tagName === "pre") as Element;
      const toolbar: Element = {
        type: "element", tagName: "div", properties: { className: ["code-toolbar"] }, children: [
          { type: "element", tagName: "span", properties: {}, children: [{ type: "text", value: label }] },
          { type: "element", tagName: "button", properties: { type: "button", dataCodeCopy: "", ariaLabel: "复制代码" }, children: [{ type: "text", value: "复制" }] }
        ]
      };
      parent.children[index] = { type: "element", tagName: "div", properties: { className: ["code-block"], ...line(node) }, children: [toolbar, pre] };
      return SKIP;
    });
  };
}

function figurePlugin() {
  return (tree: Root) => {
    visit(tree, "element", node => {
      if (node.tagName !== "p" || node.children.length !== 1) return;
      const image = node.children[0];
      if (image.type !== "element" || image.tagName !== "img") return;
      const caption = typeof image.properties.title === "string" ? image.properties.title : "";
      delete image.properties.title;
      node.tagName = "figure";
      node.properties = { className: ["figure"], ...line(node) };
      image.properties.loading = "lazy";
      image.properties.decoding = "async";
      const button: Element = { type: "element", tagName: "button", properties: { type: "button", className: ["image-trigger"], dataImageView: "", dataFullSrc: image.properties.dataFullSrc ?? image.properties.src, ariaLabel: `查看完整图片：${String(image.properties.alt ?? "图片")}` }, children: [image] };
      node.children = [button];
      if (caption) node.children.push({ type: "element", tagName: "figcaption", properties: {}, children: [{ type: "text", value: caption }] });
    });
  };
}

/** Admin previews only: each top-level block, and each item of a top-level list, carries the source line
 *  it starts on (`data-line`), so the editor can line the preview up with the source. Runs straight after
 *  remark-rehype, while blocks still have positions; the plugins after it keep the attribute. KaTeX
 *  replaces a display formula's element, so the formula is wrapped in a block that keeps the line. */
function linePlugin() {
  return (tree: Root) => {
    tree.children.forEach((node, index) => {
      if (node.type !== "element" || !node.position) return;
      const dataLine = node.position.start.line;
      const code = node.tagName === "pre" ? node.children.find(child => child.type === "element" && child.tagName === "code") as Element | undefined : undefined;
      const classes = code && Array.isArray(code.properties.className) ? code.properties.className.map(String) : [];
      if (classes.includes("language-math")) {
        tree.children[index] = { type: "element", tagName: "div", properties: { className: ["math-block"], dataLine }, children: [node] };
        return;
      }
      node.properties.dataLine = dataLine;
      if (node.tagName !== "ul" && node.tagName !== "ol") return;
      for (const item of node.children) if (item.type === "element" && item.tagName === "li" && item.position) item.properties.dataLine = item.position.start.line;
    });
  };
}
const line = (node: Element) => node.properties.dataLine === undefined ? {} : { dataLine: node.properties.dataLine };

const mathTags = ["math", "mrow", "mi", "mo", "mn", "msup", "msub", "mfrac", "mover", "munder", "munderover", "msubsup", "mroot", "msqrt", "mtext", "mtable", "mtr", "mtd", "semantics", "annotation", "mpadded", "mspace", "mstyle", "menclose", "mphantom", "mmultiscripts", "mprescripts", "none", "svg", "path"];
const sanitizeSchema: typeof defaultSchema = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), ...mathTags, "button", "figure", "figcaption"],
  attributes: {
    ...defaultSchema.attributes,
    "*": [...(defaultSchema.attributes?.["*"] ?? []), "className", "ariaHidden", "ariaLabel"],
    span: ["className", "style", "ariaHidden"],
    pre: ["className", "style", "tabIndex"],
    code: ["className"],
    button: [["type", "button"], "className", "dataCodeCopy", "dataImageView", "dataFullSrc", "ariaLabel"],
    img: ["src", "srcSet", "sizes", "alt", "width", "height", "loading", "decoding", "dataFullSrc"],
    figure: [["style", /^width:(?:[1-9]\d?|100)%$/]],
    math: ["xmlns", "display"],
    annotation: ["encoding"],
    svg: ["width", "height", "viewBox", "xmlns", "preserveAspectRatio"],
    path: ["d", "fill"],
    mspace: ["width", "height", "depth"],
    mstyle: ["displaystyle", "scriptlevel"],
    mo: ["stretchy", "fence", "separator", "lspace", "rspace", "minsize", "maxsize"],
    mtable: ["rowspacing", "columnspacing", "columnalign"],
    mtd: ["columnalign"],
    mpadded: ["width", "height", "depth", "lspace", "voffset"]
  },
  protocols: { ...defaultSchema.protocols, href: ["http", "https", "mailto"], src: ["http", "https"] }
};
// The preview's schema allows one more attribute: the source line. Public pages never carry it.
const previewSchema: typeof defaultSchema = { ...sanitizeSchema, attributes: { ...sanitizeSchema.attributes, "*": [...(sanitizeSchema.attributes?.["*"] ?? []), "dataLine"] } };

/** Only soft breaks in prose become hard breaks. Work before the HTML conversion so that
 * formatting whitespace, explicit breaks, code and math literals are left alone. */
function preserveLineBreaks() {
  return (tree: MarkdownRoot) => {
    visit(tree, node => {
      if (!("children" in node)) return;
      const parent: MarkdownParent = node;
      if (!parent.children.some(child => child.type === "text" && /[\r\n]/.test(child.value))) return;
      const children: MarkdownParent["children"] = [];
      for (const child of parent.children) {
        if (child.type !== "text" || !/[\r\n]/.test(child.value)) { children.push(child); continue; }
        const lines = child.value.split(/\r\n?|\n/);
        lines.forEach((value, index) => {
          if (index) children.push({ type: "break" });
          if (value) children.push({ type: "text", value });
        });
      }
      parent.children = children;
    });
  };
}

function mediaPlugin(records: ReturnType<typeof imageRecordMap>) {
  function properties(src: string, square = false) {
    const id = localMediaId(src), info = id ? records.get(id) : null;
    if (!id || !info) return { src: /^(data|javascript|vbscript|file):/i.test(src) || src.startsWith("//") ? "" : src, loading: "lazy", decoding: "async" };
    const widths = info.variants.filter(item => item.key !== "thumb").sort((a, b) => a.width - b.width);
    return {
      src: mediaUrl(id, square ? "thumb" : widths.at(-1)?.key),
      srcSet: square ? undefined : widths.map(item => `${mediaUrl(id, item.key)} ${item.width}w`).join(", "),
      sizes: square ? undefined : "auto, (max-width: 640px) calc(100vw - 64px), 740px",
      width: square ? 320 : info.width, height: square ? 320 : info.height,
      loading: "lazy", decoding: "async", dataFullSrc: mediaUrl(id)
    };
  }
  return () => (tree: MarkdownRoot) => {
    visit(tree, (node, _index, parent) => {
      if (node.type === "image") {
        node.data ??= {}; node.data.hProperties = properties(node.url);
      }
      if (node.type === "containerDirective") {
        node.data ??= {}; node.data.hName = "div"; node.data.hProperties = { className: ["image-grid", node.attributes?.columns === "3" ? "three" : "two"] };
      }
      if (node.type === "leafDirective") {
        const attrs = directiveAttributes(node);
        const square = parent?.type === "containerDirective";
        const image: Element = { type: "element", tagName: "img", properties: { ...properties(attrs.src, square), alt: attrs.alt }, children: [] };
        const button: Element = { type: "element", tagName: "button", properties: { type: "button", className: ["image-trigger"], dataImageView: "", dataFullSrc: image.properties.dataFullSrc ?? attrs.src, ariaLabel: `查看完整图片：${attrs.alt || "图片"}` }, children: [image] };
        const children: Element[] = [button];
        if (attrs.caption || attrs.source) children.push({ type: "element", tagName: "figcaption", properties: {}, children: [
          { type: "text", value: attrs.caption },
          ...(attrs.source ? [{ type: "text" as const, value: attrs.caption ? " · " : "" }, { type: "element" as const, tagName: "a", properties: { href: attrs.source }, children: [{ type: "text" as const, value: "来源" }] }] : [])
        ] });
        // Keep intrinsic pixel dimensions on the image. Size and align the whole figure instead.
        const placed = !square && (attrs.align !== undefined || attrs.width !== undefined);
        node.data ??= {};
        node.data.hName = "figure";
        node.data.hProperties = placed
          ? { className: ["figure", `align-${attrs.align ?? defaultPlacement.align}`], style: `width:${attrs.width ?? defaultPlacement.width}%` }
          : { className: ["figure", attrs.layout] };
        node.data.hChildren = children;
      }
    });
  };
}
// At most two renders run at once. Editor previews are refused when both are taken; public pages wait
// their turn, since a reader (or a prefetch) asking for a page must get it, not an error.
const RENDER_SLOTS = 2, RENDER_QUEUE = 32;
let activeRenders = 0;
const renderQueue: (() => void)[] = [];
function takeSlot(wait: boolean): Promise<void> | void {
  if (activeRenders < RENDER_SLOTS) { activeRenders++; return; }
  if (!wait) throw new AppError(429, "RENDER_BUSY", "预览正在处理，请稍后重试。");
  if (renderQueue.length >= RENDER_QUEUE) throw new AppError(503, "RENDER_BUSY", "页面正在生成，请稍后刷新。");
  return new Promise(resolve => renderQueue.push(() => { activeRenders++; resolve(); }));
}
function releaseSlot() { activeRenders--; renderQueue.shift()?.(); }

// Public pages render the same published Markdown over and over, and prefetching multiplies that. The
// HTML varies with the source, line-break mode, preview markers and referenced images. Include all
// four when sharing a running render or serving a cached result.
const CACHE_CHARACTERS = 16 * 1024 * 1024, CACHE_ENTRIES = 500;
type Rendered = { ids: string[]; records: string; html: string };
const globalRenders = globalThis as typeof globalThis & { limpidRenders?: { cache: Map<string, Rendered>; size: number; running: Map<string, Promise<string>> } };
const renders = globalRenders.limpidRenders ??= { cache: new Map(), size: 0, running: new Map() };
function remember(hash: string, entry: Rendered) {
  forget(hash);
  if (entry.html.length > CACHE_CHARACTERS / 4) return;
  renders.cache.set(hash, entry); renders.size += entry.html.length;
  for (const [oldest, value] of renders.cache) {
    if (renders.size <= CACHE_CHARACTERS && renders.cache.size <= CACHE_ENTRIES) break;
    renders.cache.delete(oldest); renders.size -= value.html.length;
  }
}
function forget(hash: string) {
  const entry = renders.cache.get(hash);
  if (entry) { renders.cache.delete(hash); renders.size -= entry.html.length; }
}

/** Render Markdown to sanitized HTML. `wait` queues the render when the renderer is busy (public
 *  pages); without it a busy renderer refuses with 429 (editor previews). `lines` marks blocks with
 *  their source line, for the editor's preview. */
export async function renderMarkdown(source: string, context?: DatabaseContext, { wait = false, lines = false, lineBreaks = defaultSettings.lineBreaks }: {
  wait?: boolean; lines?: boolean; lineBreaks?: LineBreaks;
} = {}) {
  const hash = sourceHash(source);
  // Version the grammar separately from the source hash: development reloads retain this cache.
  const publicKey = `md2:${hash}:${lineBreaks}`;
  const cacheKey = lines ? `${publicKey}:lines` : publicKey;
  // Share one validated tree between media discovery and rendering. Never cache the
  // mutable tree across requests; a cache hit only needs to recheck image records.
  let tree: MarkdownRoot | undefined;
  const parsed = () => tree ??= validateMarkdown(source);
  const known = renders.cache.get(cacheKey) ?? renders.cache.get(publicKey);
  const ids = known?.ids ?? documentMediaIds(parsed());
  const database = ids.length ? context ?? getDatabase() : null;
  if (database) assertMediaReady(database, ids, false);
  const records = database ? imageRecordMap(database, ids) : new Map();
  const recordKey = JSON.stringify([...records].sort(([a], [b]) => a.localeCompare(b)));
  const key = `${cacheKey}:${sourceHash(recordKey)}`;
  const cached = renders.cache.get(cacheKey);
  if (cached && cached.records === recordKey) {
    renders.cache.delete(cacheKey); renders.cache.set(cacheKey, cached);
    return { html: cached.html, sourceHash: hash };
  }
  const running = renders.running.get(key) ?? start();
  function start() {
    const slot = takeSlot(wait);
    const task = (async () => {
      await slot;
      try { return await renderHtml(parsed(), source, records, lines, lineBreaks); } finally { releaseSlot(); }
    })();
    renders.running.set(key, task);
    void task.then(html => remember(cacheKey, { ids, records: recordKey, html }), () => undefined).finally(() => renders.running.delete(key));
    return task;
  }
  return { html: await running, sourceHash: hash };
}

async function renderHtml(tree: MarkdownRoot, source: string, records: ReturnType<typeof imageRecordMap>, lines: boolean, lineBreaks: LineBreaks) {
  const start = performance.now();
  // Raw HTML/JSX is never parsed into elements. Only the renderer creates styles and math nodes.
  const renderer = unified()
    .use(mediaPlugin(records))
    .use(lineBreaks === "preserve" ? preserveLineBreaks : () => undefined)
    .use(remarkRehype, { allowDangerousHtml: false })
    .use(lines ? linePlugin : () => undefined)
    .use(codePlugin)
    .use(rehypeKatex, { trust: false, strict: "ignore", maxExpand: 1000, maxSize: 10, output: "htmlAndMathml" })
    .use(figurePlugin)
    .use(rehypeSanitize, lines ? previewSchema : sanitizeSchema)
    .use(rehypeStringify);
  const html = renderer.stringify(await renderer.run(tree, source));
  if (performance.now() - start > 5000) throw new AppError(413, "RENDER_BUDGET_EXCEEDED", "正文渲染耗时超限，请简化内容后重试。");
  return html;
}
