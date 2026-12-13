"use client";

import { Annotation, EditorSelection, StateEffect, StateField, Transaction, type EditorState } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, dropCursor, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";
import { ImageUpload, draggingFiles, imageFiles, pastedImages } from "@/lib/media-upload";
import { asBlock, galleryColumns, imagesMarkdown, type MediaInfo } from "@/lib/media";

// Pasted or dropped images upload in the background. Meanwhile a card sits under the line where they
// were pasted. The card is a decoration, not text: the draft never holds a half-finished placeholder, so
// autosave cannot store one. When every image of a batch is stored, the card becomes image Markdown.

const GROUP = 9; // a gallery holds at most nine images

/** Images pasted or dropped together. They land as one block — a gallery when there are several. */
class UploadBatch {
  items: ImageUpload[];
  /** The writer edited the document after pasting; the cursor then stays where they are typing. */
  edited = false;
  private listeners = new Set<() => void>();
  private stops: (() => void)[] = [];
  private finished = false;
  constructor(files: File[], private done: (results: MediaInfo[]) => void) {
    this.items = files.map((file, index) => new ImageUpload(file, index));
    for (const item of this.items) this.stops.push(item.subscribe(() => this.emit()));
  }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  private emit() { for (const listener of this.listeners) listener(); }
  private check() {
    if (this.finished || !this.items.every(item => item.state === "done")) return;
    this.finished = true;
    this.done(this.items.map(item => item.result!));
  }
  start() { for (const item of this.items) void item.start().then(() => this.check()); }
  retryFailed() { for (const item of this.items) if (item.state === "failed") void item.start().then(() => this.check()); }
  /** Keep the images that made it; drop the failed ones. */
  skipFailed() {
    for (const item of this.items) if (item.state === "failed") item.dispose();
    this.items = this.items.filter(item => item.state !== "failed");
    this.emit(); this.check();
  }
  cancel() {
    this.finished = true;
    for (const stop of this.stops) stop();
    for (const item of this.items) item.dispose();
    this.listeners.clear();
  }
}

const addUpload = StateEffect.define<{ pos: number; batch: UploadBatch }>({ map: (value, mapping) => ({ pos: mapping.mapPos(value.pos, 1), batch: value.batch }) });
const removeUpload = StateEffect.define<UploadBatch>();
const ownInsert = Annotation.define<boolean>();

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function button(label: string, className: string, action: () => void) {
  const node = element("button", className, label);
  node.type = "button";
  node.addEventListener("mousedown", event => event.preventDefault()); // keep the editor's selection
  node.addEventListener("click", event => { event.preventDefault(); action(); });
  return node;
}

type Parts = { thumbs: HTMLElement; name: HTMLElement; status: HTMLElement; progress: HTMLProgressElement; actions: HTMLElement; shape: string };
const parts = new WeakMap<HTMLElement, Parts>();
const subscriptions = new WeakMap<HTMLElement, () => void>();

/** Update the card in place: progress ticks only touch text and the bar; images and buttons are rebuilt
 *  only when the set of images or the failed state changes. */
function render(dom: HTMLElement, batch: UploadBatch, view: EditorView) {
  const { items } = batch;
  const failed = items.filter(item => item.state === "failed");
  const done = items.filter(item => item.state === "done").length;
  const active = items.find(item => item.state === "uploading" || item.state === "processing");
  const many = items.length > 1;
  let part = parts.get(dom);
  if (!part) {
    part = { thumbs: element("span", "cm-image-upload-thumbs"), name: element("span", "cm-image-upload-name"), status: element("span", "cm-image-upload-status"), progress: element("progress"), actions: element("span", "cm-image-upload-actions"), shape: "" };
    part.progress.max = 100; part.progress.setAttribute("aria-hidden", "true");
    const text = element("span", "cm-image-upload-text"); text.append(part.name, part.status);
    dom.append(part.thumbs, text, part.progress, part.actions);
    parts.set(dom, part);
  }
  const shape = `${items.map(item => item.preview).join("|")}#${failed.length}`;
  if (shape !== part.shape) {
    part.shape = shape;
    part.thumbs.replaceChildren(...items.slice(0, 3).map(item => { const image = element("img"); image.src = item.preview; image.alt = ""; return image; }));
    if (items.length > 3) part.thumbs.append(element("span", "cm-image-upload-more", `+${items.length - 3}`));
    part.name.textContent = many ? `${items.length} 张图片` : items[0]?.name ?? "";
    const remove = () => view.dispatch({ effects: removeUpload.of(batch) });
    const partial = many && failed.length < items.length;
    part.actions.replaceChildren(...(failed.length
      ? [button("重试", "text-button", () => batch.retryFailed()), button(partial ? "跳过失败的" : "移除", "text-button quiet", () => partial ? batch.skipFailed() : remove())]
      : [button("取消", "text-button quiet", remove)]));
    dom.dataset.state = failed.length ? "failed" : "busy";
    part.status.setAttribute("role", failed.length ? "alert" : "presentation");
  }
  part.status.textContent = failed.length
    ? `${many ? `${failed.length} 张` : ""}上传失败：${failed[0].error}`
    : active?.state === "processing" ? `${many ? `第 ${done + 1}/${items.length} 张 · ` : ""}处理尺寸…`
    : active ? `${many ? `第 ${done + 1}/${items.length} 张 · ` : ""}上传 ${active.progress}%`
    : done === items.length ? "正在插入…" : "等待上传…";
  part.status.title = failed.length ? failed[0].error : "";
  part.progress.hidden = failed.length > 0;
  part.progress.value = Math.round((done * 100 + (active?.progress ?? 0)) / Math.max(1, items.length));
}

class UploadWidget extends WidgetType {
  constructor(readonly batch: UploadBatch) { super(); }
  eq(other: UploadWidget) { return other.batch === this.batch; }
  get estimatedHeight() { return 76; }
  toDOM(view: EditorView) {
    const dom = element("div", "cm-image-upload");
    dom.contentEditable = "false";
    dom.setAttribute("aria-label", "正在上传的图片");
    render(dom, this.batch, view);
    subscriptions.set(dom, this.batch.subscribe(() => render(dom, this.batch, view)));
    return dom;
  }
  destroy(dom: HTMLElement) { subscriptions.get(dom)?.(); subscriptions.delete(dom); parts.delete(dom); }
  ignoreEvent() { return true; }
}

// The card sits under the line it was pasted on (a block widget after the position), and the image lands
// at that same position, so what the card shows is where the image ends up.
const uploads = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, transaction) {
    set = set.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (effect.is(addUpload)) set = set.update({ add: [Decoration.widget({ widget: new UploadWidget(effect.value.batch), block: true, side: 1, batch: effect.value.batch }).range(effect.value.pos)], sort: true });
      else if (effect.is(removeUpload)) set = set.update({ filter: (_from, _to, value) => value.spec.batch !== effect.value });
    }
    return set;
  },
  provide: field => EditorView.decorations.from(field)
});

function batches(state: EditorState) {
  const found = new Map<UploadBatch, number>();
  const set = state.field(uploads, false);
  if (set) for (const cursor = set.iter(); cursor.value; cursor.next()) found.set(cursor.value.spec.batch, cursor.from);
  return found;
}

function finish(view: EditorView, batch: UploadBatch, results: MediaInfo[]) {
  const pos = batches(view.state).get(batch);
  // The card was deleted with the text around it, cancelled, or the draft was replaced: insert nothing.
  if (pos === undefined) return;
  if (!results.length) { view.dispatch({ effects: removeUpload.of(batch) }); return; }
  const snippet = imagesMarkdown(results.map(item => ({ mediaId: item.id, alt: item.alt, caption: item.caption, source: item.source })), results.length > 1 ? "gallery" : "normal", galleryColumns(results.length));
  const insert = asBlock(snippet, view.state.sliceDoc(Math.max(0, pos - 2), pos), view.state.sliceDoc(pos, pos + 2));
  // If the writer is still where they pasted, move them below the image so writing simply continues. If
  // they have been typing on that line since, leave the cursor where it is.
  const { main } = view.state.selection;
  const midLine = pos > view.state.doc.lineAt(pos).from;
  const selection = main.empty && main.head === pos ? EditorSelection.cursor(batch.edited && midLine ? pos : pos + insert.length) : undefined;
  view.dispatch({
    changes: { from: pos, insert },
    effects: removeUpload.of(batch),
    selection,
    annotations: [Transaction.userEvent.of("input.paste"), isolateHistory.of("full"), ownInsert.of(true)],
    scrollIntoView: !!selection
  });
}

function start(view: EditorView, files: File[], pos: number, replace?: { from: number; to: number }) {
  const created: UploadBatch[] = [];
  for (let index = 0; index < files.length; index += GROUP) {
    const batch: UploadBatch = new UploadBatch(files.slice(index, index + GROUP), results => finish(view, batch, results));
    created.push(batch);
  }
  view.dispatch({
    changes: replace && replace.from !== replace.to ? { from: replace.from, to: replace.to } : undefined,
    selection: replace ? EditorSelection.cursor(replace.from) : undefined,
    effects: created.map(batch => addUpload.of({ pos, batch })),
    annotations: ownInsert.of(true),
    userEvent: "input.paste"
  });
  for (const batch of created) batch.start();
}

/** Upload files chosen elsewhere (the insert-image popover) the same way: a card at the caret. */
export function uploadAtCaret(view: EditorView, files: File[]) {
  if (!files.length || view.state.readOnly) return;
  const { from, to } = view.state.selection.main;
  start(view, files, from, { from, to });
  view.focus();
}

/** Paste and drop images straight into the editor. `pending` reports how many batches are uploading. */
export function imageUploads(pending: (count: number) => void) {
  const tracker = ViewPlugin.fromClass(class {
    live = new Set<UploadBatch>();
    update(update: ViewUpdate) {
      if (update.docChanged && update.transactions.some(transaction => !transaction.annotation(ownInsert))) for (const batch of this.live) batch.edited = true;
      if (update.startState.field(uploads, false) === update.state.field(uploads, false)) return;
      const present = batches(update.state);
      // A card that disappeared (deleted with its text, cancelled, or the draft reloaded) stops its upload.
      for (const batch of this.live) if (!present.has(batch)) { batch.cancel(); this.live.delete(batch); }
      for (const batch of present.keys()) this.live.add(batch);
      const count = this.live.size;
      queueMicrotask(() => pending(count));
    }
    destroy() { for (const batch of this.live) batch.cancel(); this.live.clear(); }
  });
  const dragClass = "cm-file-drag";
  return [
    uploads, tracker, dropCursor(),
    EditorView.domEventHandlers({
      paste(event, view) {
        const files = pastedImages(event.clipboardData);
        if (!files.length || view.state.readOnly) return false;
        const { from, to } = view.state.selection.main;
        start(view, files, from, { from, to });
        return true;
      },
      dragover(event, view) {
        if (!draggingFiles(event.dataTransfer)) return false;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = view.state.readOnly ? "none" : "copy";
        if (!view.state.readOnly) view.dom.classList.add(dragClass);
        return false;
      },
      dragleave(event, view) {
        if (!view.dom.contains(event.relatedTarget as Node | null)) view.dom.classList.remove(dragClass);
        return false;
      },
      drop(event, view) {
        view.dom.classList.remove(dragClass);
        if (!draggingFiles(event.dataTransfer)) return false;
        const files = imageFiles(event.dataTransfer);
        // Other files fall through to CodeMirror, which inserts plain-text files as text.
        if (!files.length) return false;
        if (view.state.readOnly) return true;
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head;
        start(view, files, pos);
        view.focus();
        return true;
      }
    })
  ];
}
