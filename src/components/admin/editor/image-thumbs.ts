"use client";

import { RangeSetBuilder } from "@codemirror/state";
import { Decoration, ViewPlugin, WidgetType, type DecorationSet, type EditorView, type ViewUpdate } from "@codemirror/view";
import { parseImageLine } from "@/lib/image-line";
import { mediaUrl } from "@/lib/media";

/* An image line ends in a small thumbnail: the text stays as it is, the picture tells which
   image it is. Clicking the thumbnail opens the image popover (排版、描述、图注) for that line. */

export type OpenImage = (line: number, anchor: HTMLElement) => void;

function thumbnail(src: string) {
  const local = /^\/media\/([0-9a-f-]{36})$/i.exec(src);
  return local ? mediaUrl(local[1], "thumb") : /^https?:\/\//i.test(src) ? src : null;
}

class Thumb extends WidgetType {
  constructor(readonly src: string, readonly alt: string, readonly line: number, readonly open: OpenImage) { super(); }
  eq(other: Thumb) { return other.src === this.src && other.alt === this.alt && other.line === this.line; }
  toDOM(view: EditorView) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cm-image-thumb";
    button.dataset.line = String(this.line);
    button.setAttribute("aria-label", `调整图片${this.alt ? `“${this.alt}”` : ""}的排版和说明`);
    button.title = "调整图片对齐、宽度和说明";
    const image = document.createElement("img");
    image.src = this.src; image.alt = ""; image.loading = "lazy"; image.decoding = "async";
    image.addEventListener("error", () => { button.dataset.failed = ""; });
    button.append(image);
    button.addEventListener("mousedown", event => event.preventDefault());
    button.addEventListener("click", event => {
      event.preventDefault();
      const pos = view.posAtDOM(button);
      this.open(view.state.doc.lineAt(pos).number, button);
    });
    return button;
  }
  ignoreEvent() { return true; }
}

function build(view: EditorView, open: OpenImage) {
  const builder = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges) {
    for (let position = from; position <= to;) {
      const line = view.state.doc.lineAt(position);
      const start = line.text.trimStart();
      if (start.startsWith("![") || start.startsWith("::image{")) {
        const image = parseImageLine(line.text);
        const src = image && thumbnail(image.src);
        if (src) builder.add(line.to, line.to, Decoration.widget({ widget: new Thumb(src, image.alt, line.number, open), side: 1 }));
      }
      position = line.to + 1;
    }
  }
  return builder.finish();
}

export function imageThumbs(open: OpenImage) {
  return ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    constructor(view: EditorView) { this.decorations = build(view, open); }
    update(update: ViewUpdate) { if (update.docChanged || update.viewportChanged) this.decorations = build(update.view, open); }
  }, { decorations: plugin => plugin.decorations });
}
