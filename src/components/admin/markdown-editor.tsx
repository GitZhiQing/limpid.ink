"use client";

import { useEffect, useRef, useState } from "react";
import { Compartment, EditorSelection, EditorState, Prec } from "@codemirror/state";
import { EditorView, drawSelection, highlightActiveLine, highlightSpecialChars, keymap, placeholder } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, redo } from "@codemirror/commands";
import { search, searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { markdown } from "@codemirror/lang-markdown";
import { imageUploads } from "./editor/image-uploads";
import { cjkEmphasis, styledSource } from "./editor/styled-source";
import { imageThumbs } from "./editor/image-thumbs";
import { selectionToolbar } from "./editor/selection-toolbar";
import { slashMenu } from "./editor/slash-menu";
import { format, paragraphBreak } from "./editor/markdown-commands";
import { BlockTools, moveBlock } from "./editor/block-tools";
import { ImagePopover, type ImageTarget } from "./editor/image-popover";
import { ImageInsert } from "./editor/image-insert";
import { compactSearchPanel } from "./editor/search-panel";

/** What the article editor can do with the text from outside: jump to a line (the preview's double
 *  click, the outline), open find, and read positions for scroll syncing. */
export type EditorHandle = { view: EditorView; goToLine: (line: number) => void };

const characters = (text: string) => Array.from(text.replace(/\s/g, "")).length;

export default function MarkdownEditor({ value, onChange, onComposition, onUploads, onCursor, focusRef, handleRef, readOnly = false }: {
  value: string; onChange: (value: string) => void; onComposition: (active: boolean) => void;
  /** How many pasted or dropped image batches are still uploading. */
  onUploads?: (count: number) => void;
  /** The line the caret is on (1-based), whenever it changes. */
  onCursor?: (line: number) => void;
  /** Set to a function that puts the caret at the start of the text (Enter in the title). */
  focusRef?: React.RefObject<() => void>;
  handleRef?: React.RefObject<EditorHandle | null>;
  readOnly?: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<EditorView | null>(null);
  const editable = useRef(new Compartment());
  const [uploading, setUploading] = useState(0);
  const [count, setCount] = useState(() => characters(value));
  const [image, setImage] = useState<ImageTarget | null>(null);
  const [inserting, setInserting] = useState<number | null>(null);
  const callbacks = useRef({ onChange, onComposition, onUploads, onCursor });
  callbacks.current = { onChange, onComposition, onUploads, onCursor };

  useEffect(() => {
    if (!container.current) return;
    let line = 0;
    const created = new EditorView({
      parent: container.current,
      state: EditorState.create({ doc: value, extensions: [
        history(), markdown({ extensions: cjkEmphasis }), styledSource, drawSelection(), highlightActiveLine(), highlightSpecialChars(),
        EditorView.lineWrapping, highlightSelectionMatches(), search({ top: true, createPanel: compactSearchPanel }),
        imageUploads(pending => { setUploading(pending); callbacks.current.onUploads?.(pending); }),
        imageThumbs((number, anchor) => setImage({ line: number, anchor, rect: anchor.getBoundingClientRect() })),
        selectionToolbar,
        slashMenu((target, from, to) => {
          target.dispatch({ changes: { from, to }, selection: EditorSelection.cursor(from), userEvent: "input.media" });
          setInserting(from);
        }),
        placeholder("写点什么，或输入 / 插入内容"),
        editable.current.of([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]),
        Prec.highest(keymap.of([
          { key: "Enter", run: target => paragraphBreak(target, false) },
          { key: "Shift-Enter", run: target => paragraphBreak(target, true) },
          { key: "Alt-ArrowUp", run: target => moveBlock(target, -1) },
          { key: "Alt-ArrowDown", run: target => moveBlock(target, 1) },
          { key: "Mod-Shift-s", run: target => format(target, "strike"), preventDefault: true },
          { key: "Mod-b", run: target => format(target, "bold") },
          { key: "Mod-i", run: target => format(target, "italic") },
          { key: "Mod-k", run: target => format(target, "link") },
          { key: "Mod-e", run: target => format(target, "code") },
          // Redo: Ctrl/⌘ Shift Z everywhere, as well as Ctrl Y on Windows and Linux.
          { key: "Mod-Shift-z", run: redo, preventDefault: true }
        ])),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
        EditorView.contentAttributes.of({ "aria-label": "Markdown 正文", spellcheck: "false", autocapitalize: "off" }),
        EditorState.phrases.of({
          Find: "查找", Replace: "替换为", next: "下一个", previous: "上一个", all: "全部选中", "match case": "区分大小写", regexp: "正则", "by word": "整词",
          replace: "替换", "replace all": "全部替换", close: "关闭查找", "Go to line": "跳到行", go: "跳转", "current match": "当前匹配", "on line": "所在行"
        }),
        EditorView.updateListener.of(update => {
          if (update.docChanged) { const text = update.state.doc.toString(); callbacks.current.onChange(text); setCount(characters(text)); }
          if (update.docChanged || update.selectionSet) {
            const current = update.state.doc.lineAt(update.state.selection.main.head).number;
            if (current !== line) { line = current; callbacks.current.onCursor?.(current); }
          }
        }),
        EditorView.domEventHandlers({
          compositionstart: () => { callbacks.current.onComposition(true); return false; },
          compositionend: () => { queueMicrotask(() => callbacks.current.onComposition(false)); return false; }
        }),
        EditorView.theme({
          // The editor grows with its text; the source pane around it scrolls (with the title above).
          "&": { fontSize: "16px", backgroundColor: "transparent", color: "var(--foreground)" },
          // Prose is written in the body face; code (inline and fenced) keeps the monospace face.
          ".cm-scroller": { fontFamily: "var(--font-sans)", lineHeight: "1.9", minWidth: "0" },
          ".cm-content": { padding: "4px 0 40vh", caretColor: "var(--accent)" },
          ".cm-line": { padding: "0 var(--source-pad, 28px)" },
          "&.cm-focused": { outline: "none" },
          ".cm-activeLine": { backgroundColor: "transparent" },
          "&.cm-focused .cm-activeLine": { backgroundColor: "var(--editor-active-line)" },
          ".cm-cursor": { borderLeftColor: "var(--accent)", borderLeftWidth: "2px" },
          ".cm-placeholder": { color: "var(--editor-marker)", fontFamily: "var(--font-sans)" },
          ".cm-selectionBackground": { backgroundColor: "var(--editor-selection) !important" },
          ".cm-dropCursor": { borderLeft: "2px solid var(--accent)" }
        })
      ] })
    });
    setView(created);
    if (focusRef) focusRef.current = () => { created.focus(); created.dispatch({ selection: EditorSelection.cursor(0), scrollIntoView: true }); };
    if (handleRef) handleRef.current = {
      view: created,
      goToLine(number) {
        const target = created.state.doc.line(Math.max(1, Math.min(number, created.state.doc.lines)));
        created.dispatch({ selection: EditorSelection.cursor(target.from), effects: EditorView.scrollIntoView(target.from, { y: "start", yMargin: 96 }) });
        created.focus();
      }
    };
    return () => { created.destroy(); if (handleRef) handleRef.current = null; setView(null); };
    // One persistent CodeMirror instance keeps the selection and undo history across view modes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (view && view.state.doc.toString() !== value) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
  }, [value, view]);
  useEffect(() => {
    view?.dispatch({ effects: editable.current.reconfigure([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]) });
  }, [readOnly, view]);

  return <div className="markdown-surface">
    <div className="markdown-editor" ref={container} data-drop-hint="松开即可插入图片" />
    {view && !readOnly && !uploading && <BlockTools view={view} insertImage={setInserting} />}
    <div className="editor-count">{count.toLocaleString("zh-CN")} 字</div>
    {uploading > 0 && <span className="sr-only" role="status">图片上传中，完成后自动插入</span>}
    <ImagePopover view={view} target={image} onClose={() => setImage(null)} />
    <ImageInsert view={view} at={inserting} onClose={() => setInserting(null)} />
  </div>;
}
