/// <reference types="vitest/globals" />
import { EditorState } from "@codemirror/state";
import { markdown } from "@codemirror/lang-markdown";
import { writingBlocks, reorderBlocks } from "../src/lib/writing-blocks";

const parse = (doc: string) => EditorState.create({ doc, extensions: [markdown()] });
it("移动段落时不拆开代码、嵌套列表、公式和图组", () => {
  const parts = ["## 标题", "正文", "```ts\nlet i = 0;\n\ni++;\n```", "- 项目\n  - 子项", "$$\na\n\nb\n$$", ":::gallery{columns=\"2\"}\n::image{src=\"a\"}\n\n::image{src=\"b\"}\n:::"];
  const state = parse(parts.join("\n\n"));
  const blocks = writingBlocks(state);
  expect(blocks.map(b => state.sliceDoc(b.from, b.to))).toEqual(parts);
  expect(blocks.slice(2).every(b => !b.simple)).toBe(true);
  const change = reorderBlocks(state, blocks, 2, 5)!;
  const next = state.update({ changes: change }).state;
  expect(next.doc.toString()).toEqual([parts[0], parts[1], parts[3], parts[4], parts[5], parts[2]].join("\n\n"));
  expect(next.sliceDoc(change.anchor)).toBe(parts[2]);
  expect(reorderBlocks(state, blocks, 0, -1)).toBeNull();
  expect(reorderBlocks(state, blocks, 1, 1)).toBeNull();
});
