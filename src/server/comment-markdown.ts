import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkCjkFriendly from "remark-cjk-friendly/parseOnly";
import remarkRehype from "remark-rehype";
import rehypeSanitize from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import type { Nodes } from "mdast";
import { AppError } from "./errors";

// Keep visitor input separate from the article pipeline (media, math, highlighting and directives).
const allowed = new Set(["root", "text", "paragraph", "break", "emphasis", "strong", "inlineCode", "code", "blockquote", "list", "listItem"]);
const renderer = unified().use(remarkParse).use(remarkCjkFriendly).use(remarkRehype)
  .use(rehypeSanitize, {
    tagNames: ["p", "br", "em", "strong", "code", "pre", "blockquote", "ul", "ol", "li"],
    attributes: {}
  }).use(rehypeStringify);

export function renderComment(markdown: string) {
  const tree = renderer.parse(markdown);
  let count = 0, readable = false;
  function check(node: Nodes, depth: number) {
    if (++count > 400 || depth > 12) throw new AppError(400, "COMMENT_COMPLEX", "评论排版过于复杂，请减少嵌套或拆分后再试。");
    if (!allowed.has(node.type)) throw new AppError(400, "COMMENT_FORMAT", "评论仅支持文字、加粗、斜体、引用、列表和代码，不支持图片、文件、链接或 HTML。");
    if ("value" in node && node.value.trim()) readable = true;
    if ("children" in node) for (const child of node.children) check(child, depth + 1);
  }
  check(tree, 0);
  if (!readable) throw new AppError(400, "EMPTY_COMMENT", "请填写评论内容。");
  return renderer.stringify(renderer.runSync(tree));
}
