"use client";

import { EditorSelection, Transaction } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";
import { completionStatus } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import { asBlock } from "@/lib/media";
import { blockSnippets, linePrefixes, type BlockKind } from "@/lib/editor-blocks";
import { inFormula } from "./styled-source";

/** Split view always keeps Enter as a raw newline. In preserve mode the writing canvas does
 * the same. Shift+Enter explicitly marks a hard break in either view, even for strict readers. */
export function paragraphBreak(view: EditorView, hardBreak: boolean) {
  const { state } = view;
  if (view.composing || state.readOnly || completionStatus(state) === "active") return false;
  if (!hardBreak && !view.dom.closest('.editor-body[data-mode="edit"][data-line-breaks="strict"]')) return false;
  const { head, empty } = state.selection.main;
  const line = state.doc.lineAt(head);
  if (!empty || head === line.from || !line.text.trim() || /^\s*(?:[/、／]|::|\$\$|!\[|\|)/.test(line.text)) return false;
  let node = syntaxTree(state).resolveInner(head, -1);
  while (node.parent?.parent) node = node.parent;
  if (!/^(Paragraph|ATXHeading[1-6])$/.test(node.name) || inFormula(view, line.number)) return false;
  const insert = hardBreak ? "  \n" : "\n\n";
  view.dispatch({ changes: { from: head, insert }, selection: EditorSelection.cursor(head + insert.length), scrollIntoView: true,
    annotations: [Transaction.userEvent.of("input.type"), isolateHistory.of("full")] });
  return true;
}

export type InlineFormat = "bold" | "italic" | "strike" | "code" | "link";

/** Bold, italic and inline code wrap the selection, or unwrap it when it is already wrapped; a link
 *  wraps it as the link text and selects the address to type over. */
export function format(view: EditorView, kind: InlineFormat) {
  if (view.state.readOnly || view.composing) return false;
  const { from, to } = view.state.selection.main;
  const selected = view.state.sliceDoc(from, to);
  let start = from, end = to, insert: string, anchor: number, head: number;
  if (kind === "link") {
    insert = `[${selected}](https://)`;
    anchor = from + selected.length + 3; head = anchor + 8;
  } else {
    const marker = kind === "bold" ? "**" : kind === "italic" ? "*" : kind === "strike" ? "~~" : selected.includes("`") ? "``" : "`";
    const pad = marker === "``" ? " " : "";
    const open = marker + pad, close = pad + marker;
    if (from >= open.length && view.state.sliceDoc(from - open.length, from) === open && view.state.sliceDoc(to, to + close.length) === close) {
      start -= open.length; end += close.length; insert = selected;
      anchor = start; head = start + selected.length;
    } else {
      insert = open + selected + close; anchor = from + open.length; head = anchor + selected.length;
    }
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

/** Put a block in place of `from`–`to` (the `/word` typed for it). Line kinds become the line's
 *  prefix; whole blocks get blank lines around them so they stand on their own. */
export function insertBlock(view: EditorView, kind: Exclude<BlockKind, "image">, from: number, to: number) {
  const prefix = linePrefixes[kind];
  if (prefix) {
    view.dispatch({ changes: { from, to, insert: prefix }, selection: EditorSelection.cursor(from + prefix.length), annotations: [Transaction.userEvent.of("input.format"), isolateHistory.of("full")], scrollIntoView: true });
    return;
  }
  const snippet = blockSnippets[kind]!;
  const insert = asBlock(snippet.text, view.state.sliceDoc(Math.max(0, from - 2), from), view.state.sliceDoc(to, to + 2));
  const lead = insert.indexOf(snippet.text);
  const caret = from + lead + snippet.caret;
  view.dispatch({
    changes: { from, to, insert },
    selection: snippet.select === undefined ? EditorSelection.cursor(caret) : EditorSelection.range(caret, from + lead + snippet.select),
    annotations: [Transaction.userEvent.of("input.format"), isolateHistory.of("full")],
    scrollIntoView: true
  });
}

/** Insert image Markdown as its own block at the selection, caret after it. */
export function insertImages(view: EditorView, snippet: string, range = view.state.selection.main) {
  if (view.state.readOnly || !snippet) return;
  const { from, to } = range;
  const insert = asBlock(snippet, view.state.sliceDoc(Math.max(0, from - 2), from), view.state.sliceDoc(to, to + 2));
  view.dispatch({ changes: { from, to, insert }, selection: EditorSelection.cursor(from + insert.length), annotations: [Transaction.userEvent.of("input.media"), isolateHistory.of("full")], scrollIntoView: true });
  view.focus();
}
