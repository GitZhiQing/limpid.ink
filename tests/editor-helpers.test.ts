/// <reference types="vitest/globals" />
import { formatImageLine, galleryAt, galleryOpening, parseImageLine } from "../src/lib/image-line";
import { outline, slashMatches } from "../src/lib/editor-blocks";
import { anchorsBetween, mapScroll } from "../src/lib/scroll-map";
import { markdownParser, directiveAttributes } from "../src/server/image-syntax";

const id = "/media/7d0b7f3e-2c1a-4a8b-9f6e-0c2d4e6f8a1b";

describe("图片行：读出和写回", () => {
  it("普通 Markdown 图片：描述、图注里的括号、引号和反斜杠来回不变", () => {
    const image = { src: id, alt: "窗边 [光线]", caption: "下午 \"自然光\" \\ 一张", source: "", layout: "normal" as const };
    const line = formatImageLine(image);
    expect(line.startsWith("![")).toBe(true);
    expect(parseImageLine(line)).toEqual({ syntax: "markdown", ...image });
    expect(parseImageLine(`![](${id})`)).toEqual({ syntax: "markdown", src: id, alt: "", caption: "", source: "", layout: "normal" });
  });
  it("有排版或来源时写成指令，解析器读到的属性和这里一致", () => {
    const image = { src: id, alt: "a & b < c", caption: "图注 \"引号\"", source: "https://example.test/x", layout: "wide" as const };
    const line = formatImageLine(image);
    expect(line.startsWith("::image{")).toBe(true);
    expect(parseImageLine(line)).toEqual({ syntax: "directive", ...image });
    const node = markdownParser.parse(line).children[0];
    expect(directiveAttributes(node)).toEqual({ src: id, layout: "wide", alt: image.alt, caption: image.caption, source: image.source });
    // Back to an ordinary image once the layout is normal and there is no source.
    expect(formatImageLine({ ...image, layout: "normal", source: "" })).toMatch(/^!\[/);
    // In a gallery it stays a directive.
    expect(formatImageLine({ ...image, layout: "normal", source: "" }, true)).toMatch(/^::image\{/);
  });
  it("单图对齐、宽度和说明能在编辑器与服务端间往返，默认值恢复为普通 Markdown", () => {
    const plain = { src: id, layout: "normal" as const, alt: "窗边 [光]", caption: '光线 "明暗" & 颜色', source: "" };
    for (const align of ["left", "center", "right"] as const) {
      const image = { ...plain, align, width: 63, source: "https://example.test/?a=1&b=2" };
      const line = formatImageLine(image);
      expect(line).toContain(`align="${align}" width="63%"`);
      expect(parseImageLine(line)).toEqual({ syntax: "directive", ...image });
      expect(directiveAttributes(markdownParser.parse(line).children[0])).toEqual(image);
    }
    expect(formatImageLine({ ...plain, width: 100, align: "center" })).toBe(formatImageLine(plain));
    expect(formatImageLine({ ...plain, width: 100, align: "right" })).toContain('align="right" width="100%"');
    expect(parseImageLine(`::image{src="${id}" width=37 align=left}`)).toMatchObject({ align: "left", width: 37 });
    expect(parseImageLine(`::image{src="${id}" width="101%"}`)).toBeNull();
    expect(parseImageLine(`::image{src="${id}" align="other"}`)).toBeNull();
  });
  it("不是单独一行的图片就不算", () => {
    expect(parseImageLine(`文字 ![图](${id})`)).toBeNull();
    expect(parseImageLine("::image{alt=\"没有地址\"}")).toBeNull();
    expect(parseImageLine("普通段落")).toBeNull();
  });
  it("找到所在的图组和列数", () => {
    const lines = [":::gallery{columns=\"3\"}", `::image{src="${id}"}`, "", `::image{src="${id}"}`, ":::", "", `![](${id})`];
    const at = (number: number) => lines[number - 1];
    expect(galleryAt(at, 2)).toEqual({ line: 1, columns: 3 });
    expect(galleryAt(at, 4)).toEqual({ line: 1, columns: 3 });
    expect(galleryAt(at, 7)).toBeNull();
    expect(galleryOpening(2)).toBe(":::gallery{columns=\"2\"}");
  });
});

describe("/ 菜单和小标题目录", () => {
  it("按名称、拼音首字母、全拼和英文匹配，名称开头的排前面", () => {
    expect(slashMatches("").length).toBe(11);
    expect(slashMatches("todo")[0].kind).toBe("todo");
    expect(slashMatches("h3")[0].kind).toBe("subheading");
    expect(slashMatches("tp").map(item => item.kind)).toEqual(["image"]);
    expect(slashMatches("列表").map(item => item.kind)).toEqual(["list", "ordered"]);
    expect(slashMatches("code").map(item => item.kind)).toEqual(["code"]);
    expect(slashMatches("gongshi").map(item => item.kind)).toEqual(["math"]);
    expect(slashMatches("zzz")).toEqual([]);
  });
  it("目录只列一到三级标题，跳过代码块和公式块，去掉行内标记", () => {
    const markdown = ["# 一", "正文", "```md", "## 代码里的不算", "```", "$$", "## 公式里的也不算", "$$", "## **加粗** 的 [链接](https://x.test)", "#### 太深", "### `代码` 标题 ##"].join("\n");
    expect(outline(markdown)).toEqual([
      { line: 1, level: 1, text: "一" },
      { line: 9, level: 2, text: "加粗 的 链接" },
      { line: 11, level: 3, text: "代码 标题" }
    ]);
  });
});

describe("分栏同步滚动的插值", () => {
  it("锚点之间按比例，顺序不一致的锚点跳过，两端对齐", () => {
    const anchors = anchorsBetween([{ source: 100, preview: 300 }, { source: 200, preview: 250 }, { source: 400, preview: 600 }, { source: 2000, preview: 10 }], 1000, 1500);
    expect(anchors).toEqual([{ source: 0, preview: 0 }, { source: 100, preview: 300 }, { source: 400, preview: 600 }, { source: 1000, preview: 1500 }]);
    expect(mapScroll(anchors, 50, "source")).toBe(150);
    expect(mapScroll(anchors, 250, "source")).toBe(450);
    expect(mapScroll(anchors, 700, "source")).toBe(1050);
    expect(mapScroll(anchors, 5000, "source")).toBe(1500);
    expect(mapScroll(anchors, 450, "preview")).toBe(250);
    expect(mapScroll(anchors, -10, "preview")).toBe(0);
  });
  it("一侧不能滚动时，另一侧停在顶部", () => {
    const anchors = anchorsBetween([], 0, 800);
    expect(mapScroll(anchors, 0, "source")).toBe(0);
    expect(mapScroll(anchors, 400, "preview")).toBe(0);
  });
});
