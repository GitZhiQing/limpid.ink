import type { EditorState } from "@codemirror/state";
import { ensureSyntaxTree } from "@codemirror/language";

export type WritingBlock = { from: number; to: number; simple: boolean };

/** Compute boundaries only on a block command, not on every keystroke. Use top-level
 * Markdown nodes to keep nested lists, code fences and tables intact. Math and galleries
 * are custom syntax: coalesce the nodes between their delimiters, even across blank lines. */
export function writingBlocks(state: EditorState): WritingBlock[] {
  const doc = state.doc;
  const tree = ensureSyntaxTree(state, doc.length, 60);
  if (!tree) return [];
  const blocks: WritingBlock[] = [];
  let close: RegExp | undefined;
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    const start = doc.lineAt(node.from), end = doc.lineAt(node.to);
    const prev = blocks.at(-1);
    const block = prev && (close || prev.to >= start.from) ? prev : null;
    if (block) { block.to = end.to; block.simple = false; }
    else blocks.push({ from: start.from, to: end.to, simple: start.number === end.number && /^(Paragraph|ATXHeading[1-6]|BulletList|OrderedList|Blockquote)$/.test(node.name) && !/^\s*(?:\$\$|::|!\[)/.test(start.text) });
    if (/^(FencedCode|CodeBlock)$/.test(node.name) && !close) continue;
    for (let i = start.number; i <= end.number; i++) {
      const text = doc.line(i).text.trim();
      if (close) { if (close.test(text)) close = undefined; }
      else if (/^:::gallery\b/.test(text)) close = /^:::$/;
      else if (text === "$$") close = /^\$\$$/;
    }
  }
  return blocks;
}

/** Move one complete block into another slot. Leave separators and all outside text intact. */
export function reorderBlocks(state: EditorState, ranges: WritingBlock[], source: number, target: number) {
  if (source === target || !ranges[source] || !ranges[target]) return null;
  const slots = ranges.slice(Math.min(source, target), Math.max(source, target) + 1);
  const texts = slots.map(b => state.sliceDoc(b.from, b.to));
  if (source < target) texts.push(texts.shift()!); else texts.unshift(texts.pop()!);
  let insert = "", anchor = slots[0].from;
  for (let i = 0; i < slots.length; i++) {
    if (i) {
      const gap = state.sliceDoc(slots[i - 1].to, slots[i].from);
      // Headings may border paragraphs without a blank line. After a move two paragraphs
      // would otherwise collapse into one, or a list could absorb its new neighbour.
      insert += gap === "\n" ? "\n\n" : gap;
    }
    if (i === (source < target ? slots.length - 1 : 0)) anchor += insert.length;
    insert += texts[i];
  }
  return { from: slots[0].from, to: slots.at(-1)!.to, insert, anchor };
}
