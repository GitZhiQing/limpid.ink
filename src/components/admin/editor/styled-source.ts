"use client";

import { RangeSetBuilder, type EditorState, type Text } from "@codemirror/state";
import { Decoration, ViewPlugin, type DecorationSet, type EditorView, type ViewUpdate } from "@codemirror/view";
import { HighlightStyle, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { InlineContext, type MarkdownConfig } from "@lezer/markdown";
import {
  classifyCharacter, classifyPrecedingCharacter, isCjk, isCjkOrIvs, isCodeHighSurrogate, isCodeLowSurrogate,
  isNonCjkPunctuation, isSpaceOrPunctuation, isUnicodeWhitespace
} from "micromark-extension-cjk-friendly-util";

/* Styled source (the iA Writer way): every character stays; the marks (`#` `**` `>` `-`,
   link brackets, fences) are faint, headings are larger by level, bold and italic show as such, link
   text is blue and its address faint. Code, formulas and image directives are set in the mono face. */

// Lezer positions count UTF-16 units; both sides of a delimiter need whole code points.
function codePointBefore(text: string, offset: number) {
  if (offset <= 0) return null;
  const last = text.charCodeAt(offset - 1);
  if (offset > 1 && isCodeLowSurrogate(last) && isCodeHighSurrogate(text.charCodeAt(offset - 2))) {
    return text.codePointAt(offset - 2) ?? null;
  }
  return last;
}

// CommonMark §6.2 with the same CJK character classes as remark-cjk-friendly (#650).
// Replace only flanking detection. Lezer still pairs runs, splits *** and handles nesting.
export const cjkEmphasis: MarkdownConfig = {
  parseInline: [{
    name: "Emphasis",
    parse(cx, marker, start) {
      const star = marker === 42; // '*'
      if (!star && marker !== 95) return -1; // '_'
      let end = start + 1;
      while (cx.char(end) === marker) end++;
      const offset = start - cx.offset;
      const previous = codePointBefore(cx.text, offset);
      // The extra lookbehind is only used for a general-use variation selector.
      const before = classifyPrecedingCharacter(classifyCharacter(previous), () => codePointBefore(cx.text, offset - 1), previous);
      const after = classifyCharacter(cx.text.codePointAt(end - cx.offset) ?? null);
      const cjk = isCjkOrIvs(before) || isCjk(after);
      const left = !isUnicodeWhitespace(after) && (cjk || !isNonCjkPunctuation(after) || isSpaceOrPunctuation(before));
      const right = !isUnicodeWhitespace(before) && (cjk || !isNonCjkPunctuation(before) || isSpaceOrPunctuation(after));
      return cx.addDelimiter(star ? InlineContext.emphasisAsterisk : InlineContext.emphasisUnderscore, start, end,
        left && (star || !right || isSpaceOrPunctuation(before)),
        right && (star || !left || isSpaceOrPunctuation(after)));
    }
  }]
};

const marks = "var(--editor-marker)";
const sourceHighlight = HighlightStyle.define([
  { tag: tags.heading1, fontSize: "var(--source-h1-size, 24px)", fontWeight: "600", color: "var(--foreground)" },
  { tag: tags.heading2, fontSize: "var(--source-h2-size, 20px)", fontWeight: "600", color: "var(--foreground)" },
  { tag: tags.heading3, fontSize: "var(--source-h3-size, 18px)", fontWeight: "600", color: "var(--foreground)" },
  { tag: [tags.heading4, tags.heading5, tags.heading6], fontWeight: "600", color: "var(--foreground)" },
  { tag: tags.strong, fontWeight: "600", color: "var(--foreground)" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: tags.link, color: "var(--accent)" },
  { tag: tags.url, color: marks },
  { tag: tags.monospace, color: "var(--editor-code)", fontFamily: "var(--font-mono)", fontSize: "14px" },
  { tag: tags.quote, color: "var(--secondary-foreground)" },
  { tag: [tags.processingInstruction, tags.contentSeparator, tags.labelName, tags.meta, tags.string], color: marks }
]);

const lineClass = (name: string) => Decoration.line({ class: name });
const headingLines = [1, 2, 3, 4, 5, 6].map(level => lineClass(`cm-heading-line cm-h${level}`));
const codeLine = lineClass("cm-code-line"), mathLine = lineClass("cm-math-line"), directiveLine = lineClass("cm-directive-line");

/** Line numbers inside display formulas (`$$` on lines of their own). The Markdown grammar does not
 *  know formulas, so they are found by scanning, once per change of the text. */
function mathLines(doc: Text) {
  const lines = new Set<number>();
  let open = false, fenced = false;
  for (let number = 1; number <= doc.lines; number++) {
    const text = doc.line(number).text.trim();
    if (/^(```|~~~)/.test(text)) { if (!open) fenced = !fenced; continue; }
    if (fenced) continue;
    if (open) { lines.add(number); if (text.endsWith("$$")) open = false; continue; }
    if (text.startsWith("$$")) { lines.add(number); open = !(text.length > 3 && text.endsWith("$$")); }
  }
  return lines;
}

function lineDecorations(view: EditorView, math: Set<number>) {
  const builder = new RangeSetBuilder<Decoration>();
  const tree = syntaxTree(view.state);
  const marked = new Map<number, Decoration>();
  for (const { from, to } of view.visibleRanges) {
    tree.iterate({ from, to, enter: node => {
      const heading = /^(?:ATX|Setext)Heading(\d)$/.exec(node.name);
      if (heading) { marked.set(view.state.doc.lineAt(node.from).from, headingLines[Number(heading[1]) - 1]); return false; }
      if (node.name === "FencedCode" || node.name === "CodeBlock") {
        for (let position = node.from; position <= node.to;) {
          const line = view.state.doc.lineAt(position);
          marked.set(line.from, codeLine);
          position = line.to + 1;
        }
        return false;
      }
    } });
    for (let position = from; position <= to;) {
      const line = view.state.doc.lineAt(position);
      if (!marked.has(line.from)) {
        if (math.has(line.number)) marked.set(line.from, mathLine);
        else if (/^\s*:{2,3}(image|gallery|\s*$)/.test(line.text)) marked.set(line.from, directiveLine);
      }
      position = line.to + 1;
    }
  }
  for (const [from, decoration] of [...marked].sort((a, b) => a[0] - b[0])) builder.add(from, from, decoration);
  return builder.finish();
}

const lines = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  math: Set<number>;
  constructor(view: EditorView) { this.math = mathLines(view.state.doc); this.decorations = lineDecorations(view, this.math); }
  update(update: ViewUpdate) {
    if (update.docChanged) this.math = mathLines(update.state.doc);
    if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) this.decorations = lineDecorations(update.view, this.math);
  }
}, { decorations: plugin => plugin.decorations });

/** Keep delimiters editable on the active line, visually quiet elsewhere. The characters stay
 * in the document, including when copying a selection, undoing or switching to the split view. */
function delimiters(view: EditorView) {
  const { state } = view;
  const ranges: import("@codemirror/state").Range<Decoration>[] = [];
  const { from, to } = state.selection.main;
  const start = state.doc.lineAt(from).from, end = state.doc.lineAt(to).to;
  syntaxTree(state).iterate({ ...view.viewport, enter(node) {
    if (node.from >= start && node.to <= end) return false;
    if (node.name === "FencedCode" || node.name === "CodeBlock") return false;
    if (node.name === "HeaderMark" || node.name === "EmphasisMark" || node.name === "StrikethroughMark" || node.name === "CodeMark") {
      const tail = node.name === "HeaderMark" && state.sliceDoc(node.to, node.to + 1) === " " ? 1 : 0;
      ranges.push(Decoration.mark({ class: "cm-quiet-mark" }).range(node.from, node.to + tail));
    }
  } });
  return Decoration.set(ranges, true);
}
const quietMarks = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = delimiters(view); }
  update(change: ViewUpdate) {
    if (change.docChanged || change.selectionSet || change.viewportChanged || syntaxTree(change.startState) !== syntaxTree(change.state)) this.decorations = delimiters(change.view);
  }
}, { decorations: plugin => plugin.decorations });
export const styledSource = [syntaxHighlighting(sourceHighlight), lines, quietMarks];

export function inFormula(view: EditorView, number: number) {
  return view.plugin(lines)?.math.has(number) ?? false;
}

/** Is `pos` inside a code block (where `/` is just a character)? */
export function inCode(state: EditorState, pos: number) {
  for (let node: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null = syntaxTree(state).resolveInner(pos, -1); node; node = node.parent) {
    if (node.name === "FencedCode" || node.name === "CodeBlock" || node.name === "InlineCode") return true;
  }
  return false;
}
