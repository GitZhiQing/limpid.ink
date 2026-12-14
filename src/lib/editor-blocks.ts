/** What `/` at the start of a line offers, and the headings the edit view lists beside the
 *  text. Plain data, shared by the editor and its tests. */

export type BlockKind = "heading" | "subheading" | "todo" | "quote" | "list" | "ordered" | "code" | "math" | "table" | "rule" | "image";
export type SlashItem = { kind: BlockKind; label: string; hint: string; keys: string[] };

// Keys: pinyin initials and full pinyin, then the English and Markdown words people already know.
const slashItems: SlashItem[] = [
  { kind: "heading", label: "小标题", hint: "##", keys: ["xbt", "biaoti", "xiaobiaoti", "bt", "h2", "heading", "title"] },
  { kind: "quote", label: "引用", hint: ">", keys: ["yy", "yinyong", "quote", "blockquote"] },
  { kind: "list", label: "列表", hint: "-", keys: ["lb", "liebiao", "list", "ul", "bullet"] },
  { kind: "ordered", label: "有序列表", hint: "1.", keys: ["yxlb", "youxu", "youxuliebiao", "ol", "ordered", "number"] },
  { kind: "code", label: "代码块", hint: "```", keys: ["dmk", "daima", "daimakuai", "code", "pre"] },
  { kind: "math", label: "公式", hint: "$$", keys: ["gs", "gongshi", "math", "latex", "katex", "formula"] },
  { kind: "table", label: "表格", hint: "| |", keys: ["bg", "biaoge", "table"] },
  { kind: "rule", label: "分隔线", hint: "---", keys: ["fgx", "fenge", "fengexian", "hr", "rule", "line", "divider"] },
  { kind: "image", label: "图片", hint: "插入", keys: ["tp", "tupian", "image", "img", "picture", "photo"] },
  { kind: "todo", label: "待办事项", hint: "- [ ]", keys: ["todo", "task", "daiban", "db"] },
  { kind: "subheading", label: "三级标题", hint: "###", keys: ["h3", "sjbt", "sanji"] }
];

/** Items for what follows the `/`: the label, or the start of a key. Labels that begin with it first. */
export function slashMatches(query: string): SlashItem[] {
  const value = query.trim().toLowerCase();
  if (!value) return slashItems;
  const rank = (item: SlashItem) => item.label.startsWith(value) ? 0 : item.label.includes(value) ? 1 : item.keys.some(key => key.startsWith(value)) ? 2 : -1;
  return slashItems.map(item => ({ item, score: rank(item) })).filter(entry => entry.score >= 0).sort((a, b) => a.score - b.score).map(entry => entry.item);
}

/** Line prefixes, and whole blocks with where the caret goes (`select` selects up to that offset). */
export const linePrefixes: Partial<Record<BlockKind, string>> = { heading: "## ", subheading: "### ", todo: "- [ ] ", quote: "> ", list: "- ", ordered: "1. " };
export const blockSnippets: Partial<Record<BlockKind, { text: string; caret: number; select?: number }>> = {
  code: { text: "```\n\n```", caret: 4 },
  math: { text: "$$\n\n$$", caret: 3 },
  table: { text: "| 列 1 | 列 2 |\n| --- | --- |\n|  |  |", caret: 2, select: 5 },
  rule: { text: "---", caret: 3 }
};

export type OutlineItem = { line: number; level: number; text: string };
/** Headings of levels 1–3, outside code and display formulas, with inline marks taken off. */
export function outline(markdown: string): OutlineItem[] {
  const items: OutlineItem[] = [];
  let fence: string | null = null;
  markdown.split("\n").forEach((text, index) => {
    const trimmed = text.trimStart();
    if (fence) { if (trimmed.startsWith(fence)) fence = null; return; }
    const open = /^(`{3,}|~{3,}|\$\$)/.exec(trimmed);
    if (open) { if (!(open[1] === "$$" && trimmed.length > 2 && trimmed.trimEnd().endsWith("$$") && trimmed.trimEnd().length > 3)) fence = open[1]; return; }
    const heading = /^(#{1,3})[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(text);
    if (!heading) return;
    const plain = heading[2].replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/(\*\*|__|\*|_|`|~~)/g, "").trim();
    if (plain) items.push({ line: index + 1, level: heading[1].length, text: plain });
  });
  return items;
}
