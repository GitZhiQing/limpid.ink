"use client";

import { useEffect, useRef, useState } from "react";
import { Compartment, EditorSelection, EditorState, Prec, RangeSetBuilder, Transaction } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, drawSelection, highlightActiveLine, highlightSpecialChars, keymap, placeholder, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, redo, redoDepth, undo, undoDepth, isolateHistory } from "@codemirror/commands";
import { HighlightStyle, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { openSearchPanel, search, searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { markdown } from "@codemirror/lang-markdown";
import { tags } from "@lezer/highlight";
import { MediaPicker } from "./media-picker";
import { imageUploads } from "./editor-image-uploads";
import { asBlock, imagesMarkdown } from "@/lib/media";

type Format = "bold" | "italic" | "heading" | "quote" | "list" | "code" | "link";

function format(view: EditorView, kind: Format) {
  if (view.state.readOnly || view.composing) return false;
  const { from, to } = view.state.selection.main;
  const selected = view.state.sliceDoc(from, to);
  let start = from, end = to, insert = "", anchor = from, head = to;
  if (kind === "bold" || kind === "italic") {
    const marker = kind === "bold" ? "**" : "*";
    if (from >= marker.length && view.state.sliceDoc(from - marker.length, from) === marker && view.state.sliceDoc(to, to + marker.length) === marker) {
      start -= marker.length; end += marker.length; insert = selected;
      anchor = start; head = start + selected.length;
    } else {
      insert = marker + selected + marker; anchor = from + marker.length; head = anchor + selected.length;
    }
  } else if (kind === "code") {
    const leading = from > 0 && view.state.sliceDoc(from - 1, from) !== "\n" ? "\n" : "";
    const trailing = to < view.state.doc.length && view.state.sliceDoc(to, to + 1) !== "\n" ? "\n" : "";
    insert = `${leading}\`\`\`\n${selected}\n\`\`\`${trailing}`;
    anchor = from + leading.length + 4; head = anchor + selected.length;
  } else if (kind === "link") {
    insert = `[${selected}](https://)`;
    anchor = from + selected.length + 3; head = anchor + 8;
  } else {
    start = view.state.doc.lineAt(from).from;
    end = view.state.doc.lineAt(to > from ? to - 1 : to).to;
    const lines = view.state.sliceDoc(start, end).split("\n");
    const prefix = kind === "heading" ? "## " : kind === "quote" ? "> " : "- ";
    const remove = lines.every(line => line.startsWith(prefix));
    insert = lines.map(line => remove ? line.slice(prefix.length) : prefix + (kind === "heading" ? line.replace(/^#{1,6}\s+/, "") : line)).join("\n");
    anchor = start + (remove ? 0 : prefix.length); head = start + insert.length;
  }
  view.dispatch({
    changes: { from: start, to: end, insert },
    selection: EditorSelection.range(anchor, head),
    annotations: [Transaction.userEvent.of("input.format"), isolateHistory.of("full")],
    scrollIntoView: true
  });
  view.focus();
  return true;
}

// Fenced code bodies are not tagged by the Markdown highlighter, so mark their lines from the syntax tree.
const codeLineMark = Decoration.line({ class: "cm-code-line" });
function codeLineDecorations(view: EditorView) {
  const builder = new RangeSetBuilder<Decoration>();
  const tree = syntaxTree(view.state);
  for (const { from, to } of view.visibleRanges) {
    tree.iterate({ from, to, enter: node => {
      if (node.name !== "FencedCode") return;
      for (let position = node.from; position <= node.to;) {
        const line = view.state.doc.lineAt(position);
        builder.add(line.from, line.from, codeLineMark);
        position = line.to + 1;
      }
      return false;
    } });
  }
  return builder.finish();
}
const codeLines = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = codeLineDecorations(view); }
  update(update: ViewUpdate) { if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) this.decorations = codeLineDecorations(update.view); }
}, { decorations: plugin => plugin.decorations });

const writingHighlight = HighlightStyle.define([
  { tag: tags.heading, color: "var(--color-link)", fontWeight: "600" },
  { tag: tags.strong, fontWeight: "600", color: "var(--color-ink)" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: [tags.link, tags.url], color: "var(--color-link)", textDecoration: "underline", textUnderlineOffset: "3px" },
  { tag: tags.monospace, color: "var(--editor-code)", fontFamily: "var(--font-mono)", fontSize: "14px" },
  { tag: tags.quote, color: "var(--color-muted)" },
  { tag: [tags.processingInstruction, tags.meta, tags.punctuation], color: "var(--editor-marker)" },
  { tag: tags.strikethrough, textDecoration: "line-through" }
]);

function ToolIcon({ kind }: { kind: "quote" | "list" | "code" | "link" | "undo" | "redo" | "search" }) {
  const paths = {
    quote: "M4 5h5v6H4zm11 0h5v6h-5M9 11c0 4-2 6-5 6m16-6c0 4-2 6-5 6",
    list: "M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01",
    code: "m8 7-5 5 5 5m8-10 5 5-5 5m-3-12-2 14",
    link: "m10 13 4-4m-6 5-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m2 5 1-1a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0",
    undo: "M9 5 4 10l5 5M4 10h9a6 6 0 0 1 6 6v3",
    redo: "m15 5 5 5-5 5m5-5h-9a6 6 0 0 0-6 6v3",
    search: "M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0m-2 4 6 6"
  };
  return <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[kind]} /></svg>;
}

export default function MarkdownEditor({ value, onChange, onComposition, onUploads, focusRef, readOnly = false }: {
  value: string; onChange: (value: string) => void; onComposition: (active: boolean) => void;
  /** How many pasted or dropped image batches are still uploading. */
  onUploads?: (count: number) => void;
  /** Set to a function that puts the caret at the start of the text (Enter in the title). */
  focusRef?: React.RefObject<() => void>;
  readOnly?: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const editable = useRef(new Compartment());
  const [selectingImages, setSelectingImages] = useState(false);
  const [uploading, setUploading] = useState(0);
  const callbacks = useRef({ onChange, onComposition, onUploads });
  callbacks.current = { onChange, onComposition, onUploads };
  const [metrics, setMetrics] = useState({ characters: Array.from(value.replace(/\s/g, "")).length, line: 1, column: 1, undo: 0, redo: 0 });
  useEffect(() => {
    if (!container.current) return;
    const view = new EditorView({
      parent: container.current,
      state: EditorState.create({ doc: value, extensions: [
        history(), markdown(), syntaxHighlighting(writingHighlight), drawSelection(), highlightActiveLine(), highlightSpecialChars(),
        codeLines, EditorView.lineWrapping, highlightSelectionMatches(), search({ top: true }),
        imageUploads(count => { setUploading(count); callbacks.current.onUploads?.(count); }),
        placeholder("写点什么"),
        editable.current.of([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]),
        Prec.highest(keymap.of([
          { key: "Mod-b", run: view => format(view, "bold") },
          { key: "Mod-i", run: view => format(view, "italic") },
          { key: "Mod-k", run: view => format(view, "link") }
        ])),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
        EditorView.contentAttributes.of({ "aria-label": "Markdown 正文", spellcheck: "false", autocapitalize: "off" }),
        EditorState.phrases.of({
          Find: "查找", Replace: "替换为", next: "下一个", previous: "上一个", all: "全部选中", "match case": "区分大小写", regexp: "正则", "by word": "整词",
          replace: "替换", "replace all": "全部替换", close: "关闭查找", "Go to line": "跳到行", go: "跳转", "current match": "当前匹配", "on line": "所在行"
        }),
        EditorView.updateListener.of(update => {
          if (update.docChanged) callbacks.current.onChange(update.state.doc.toString());
          if (update.docChanged || update.selectionSet || update.transactions.length) {
            const line = update.state.doc.lineAt(update.state.selection.main.head);
            const column = Array.from(update.state.sliceDoc(line.from, update.state.selection.main.head)).length + 1;
            setMetrics(previous => ({
              characters: update.docChanged ? Array.from(update.state.doc.toString().replace(/\s/g, "")).length : previous.characters,
              line: line.number, column, undo: undoDepth(update.state), redo: redoDepth(update.state)
            }));
          }
        }),
        EditorView.domEventHandlers({
          compositionstart: () => { callbacks.current.onComposition(true); return false; },
          compositionend: () => { queueMicrotask(() => callbacks.current.onComposition(false)); return false; }
        }),
        EditorView.theme({
          "&": { height: "100%", fontSize: "16px", backgroundColor: "var(--color-paper)", color: "var(--color-ink)" },
          // Prose is written in the body face; code (inline and fenced) keeps the monospace face.
          ".cm-scroller": { fontFamily: "var(--font-sans)", lineHeight: "1.9", overflow: "auto", minWidth: "0", overscrollBehavior: "contain" },
          ".cm-content": { padding: "28px 0 120px", caretColor: "var(--color-link)" },
          ".cm-line": { padding: "0 28px" },
          ".cm-line.cm-code-line": { fontFamily: "var(--font-mono)", fontSize: "14px", backgroundColor: "var(--color-field)" },
          "&.cm-focused": { outline: "none" },
          ".cm-activeLine": { backgroundColor: "transparent" },
          "&.cm-focused .cm-activeLine": { backgroundColor: "var(--editor-active-line)" },
          ".cm-cursor": { borderLeftColor: "var(--color-link)", borderLeftWidth: "2px" },
          ".cm-placeholder": { color: "var(--editor-marker)", fontFamily: "var(--font-sans)" },
          ".cm-selectionBackground": { backgroundColor: "var(--editor-selection) !important" },
          ".cm-panels": { fontFamily: "var(--font-sans)", fontSize: "var(--fs-xs)", backgroundColor: "var(--color-wash)", color: "var(--color-ink)", borderColor: "var(--color-line)" },
          ".cm-search": { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px", padding: "10px 32px 10px 12px" },
          ".cm-search br": { flexBasis: "100%", height: "0" },
          ".cm-search input.cm-textfield": { height: "var(--control-sm)", margin: "0", padding: "0 8px", border: "2px solid transparent", background: "var(--color-paper)", borderRadius: "var(--radius)", fontSize: "var(--fs-sm)", maxWidth: "100%" },
          ".cm-search input.cm-textfield:focus": { borderColor: "var(--color-link)", outline: "none" },
          ".cm-search .cm-button": { height: "var(--control-sm)", margin: "0", padding: "0 10px", backgroundImage: "none", background: "var(--color-paper)", border: "1px solid var(--color-line)", borderRadius: "var(--radius)", color: "var(--color-ink)", fontSize: "var(--fs-xs)" },
          ".cm-search .cm-button:hover": { borderColor: "var(--color-link)", color: "var(--color-link)" },
          ".cm-search label": { display: "inline-flex", alignItems: "center", gap: "4px", margin: "0", color: "var(--color-muted-strong)", fontSize: "var(--fs-xs)" },
          ".cm-search input[type=checkbox]": { width: "14px", height: "14px", margin: "0", accentColor: "var(--color-link)" },
          ".cm-search button[name=close]": { top: "8px", right: "10px", color: "var(--color-muted)", fontSize: "18px" },
          ".cm-dropCursor": { borderLeft: "2px solid var(--color-link)" }
        })
      ] })
    });
    editor.current = view;
    if (focusRef) focusRef.current = () => { view.focus(); view.dispatch({ selection: EditorSelection.cursor(0), scrollIntoView: true }); };
    return () => { view.destroy(); editor.current = null; };
    // One persistent CodeMirror instance keeps the selection and undo history across view modes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const view = editor.current;
    if (view && view.state.doc.toString() !== value) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
  }, [value]);
  useEffect(() => {
    editor.current?.dispatch({ effects: editable.current.reconfigure([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]) });
  }, [readOnly]);
  function tool(kind: Format) { if (editor.current) format(editor.current, kind); }
  return <div className="markdown-surface">
    <div className="source-toolbar" role="toolbar" aria-label="Markdown 格式工具">
      <div className="format-tools">
        <button className="editor-tool tool-bold" type="button" aria-label="加粗" title="加粗 · Ctrl/⌘ B" disabled={readOnly} onClick={() => tool("bold")}>B</button>
        <button className="editor-tool tool-italic" type="button" aria-label="斜体" title="斜体 · Ctrl/⌘ I" disabled={readOnly} onClick={() => tool("italic")}>I</button>
        <button className="editor-tool tool-heading" type="button" aria-label="二级标题" title="二级标题" disabled={readOnly} onClick={() => tool("heading")}>H<span>2</span></button>
        {(["quote", "list", "code", "link"] as const).map((kind, index) => <button key={kind} className="editor-tool" type="button" aria-label={["引用", "无序列表", "代码块", "链接"][index]} title={["引用", "无序列表", "代码块", "链接 · Ctrl/⌘ K"][index]} disabled={readOnly} onClick={() => tool(kind)}><ToolIcon kind={kind} /></button>)}
      </div>
      <div className="utility-tools">
        <button className="editor-tool" type="button" aria-label="插入图片" title="插入图片 · 也可直接粘贴或拖入" disabled={readOnly} onClick={() => setSelectingImages(true)}><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="1" /><path d="m3 17 6-6 5 5 3-3 4 4" /><circle cx="16" cy="8" r="1.5" /></svg></button>
        <button className="editor-tool" type="button" aria-label="撤销" title="撤销 · Ctrl/⌘ Z" disabled={readOnly || !metrics.undo} onClick={() => { if (editor.current) { undo(editor.current); editor.current.focus(); } }}><ToolIcon kind="undo" /></button>
        <button className="editor-tool" type="button" aria-label="重做" title="重做" disabled={readOnly || !metrics.redo} onClick={() => { if (editor.current) { redo(editor.current); editor.current.focus(); } }}><ToolIcon kind="redo" /></button>
        <button className="editor-tool" type="button" aria-label="查找替换" title="查找替换 · Ctrl/⌘ F" onClick={() => { if (editor.current) openSearchPanel(editor.current); }}><ToolIcon kind="search" /></button>
      </div>
    </div>
    <div className="markdown-editor" ref={container} data-drop-hint="松开即可插入图片" />
    <div className="editor-count" aria-hidden="true">{metrics.characters.toLocaleString("zh-CN")} 字</div>
    {uploading > 0 && <span className="sr-only" role="status">图片上传中，完成后自动插入</span>}
    <MediaPicker open={selectingImages} onOpenChange={value => { setSelectingImages(value); if (!value) editor.current?.focus(); }} onSelect={(items, layout, columns) => {
      const view = editor.current; if (!view || readOnly) return;
      const snippet = imagesMarkdown(items, layout, columns);
      const { from, to } = view.state.selection.main;
      const insert = asBlock(snippet, view.state.sliceDoc(Math.max(0, from - 2), from), view.state.sliceDoc(to, to + 2));
      view.dispatch({ changes: { from, to, insert }, selection: EditorSelection.cursor(from + insert.length), annotations: [Transaction.userEvent.of("input.media"), isolateHistory.of("full")], scrollIntoView: true });
    }} />
  </div>;
}
