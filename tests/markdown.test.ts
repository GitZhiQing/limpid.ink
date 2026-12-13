/// <reference types="vitest/globals" />
import { renderMarkdown, searchText } from "../src/server/markdown";

describe("安全 Markdown 与真实渲染", () => {
  it("支持中文、GFM 表格、Shiki 代码与 KaTeX 公式", async () => {
    const source = "# 中文排版\n\n正文 **加粗**。\n\n| 名称 | 值 |\n| --- | --- |\n| 中文 | 42 |\n\n```ts\nconst answer: number = 42;\n```\n\n行内 $x^2$，以及\n\n$$\n\\bar{x} = \\frac{1}{n}\\sum_{i=1}^{n} x_i\n$$";
    const { html } = await renderMarkdown(source);
    expect(html).toContain("中文排版"); expect(html).toContain("<table>");
    expect(html).toContain("shiki"); expect(html).toContain("data-code-copy");
    expect(html).toContain("katex"); expect(html).toContain("<math");
    expect(html).toContain("<mfrac>"); expect(html).toContain("const");
    expect(searchText(source)).toContain("中文");
  });
  it("不执行原始 HTML、JSX、事件属性与危险链接", async () => {
    const { html } = await renderMarkdown("<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n<Component />\n\n[危险链接](javascript:alert%281%29)\n\n![图片](data:image/svg+xml,test)\n\n$\\href{javascript:alert(1)}{x}$");
    expect(html).not.toMatch(/<script|onerror=|<Component|href="javascript:|src="data:/i);
  });
  it("图片 alt 不承担布局，图注独立且不会注入 HTML", async () => {
    const { html } = await renderMarkdown('![窗边的光线](https://example.test/photo.jpg "下午的自然光")');
    expect(html).toContain('alt="窗边的光线"'); expect(html).toContain("<figcaption>下午的自然光</figcaption>");
    expect(html).toContain("data-image-view");
  });
  it("公开页面排队等待渲染，同一正文只渲染一次；编辑预览在繁忙时仍明确拒绝", async () => {
    const sources = Array.from({ length: 6 }, (_, index) => `# 并发 ${index}\n\n\`\`\`ts\nconst value${index} = ${index};\n\`\`\``);
    const pages = await Promise.all(sources.map(source => renderMarkdown(source, undefined, { wait: true })));
    pages.forEach((page, index) => expect(page.html).toContain(`并发 ${index}`));
    const previews = await Promise.allSettled(sources.map((source, index) => renderMarkdown(`${source}\n\n预览 ${index}`)));
    expect(previews.some(item => item.status === "rejected" && item.reason.status === 429)).toBe(true);
    // Rendered pages come from the cache even while the renderer is busy, and repeat the same HTML.
    const again = await Promise.all(sources.map(source => renderMarkdown(source)));
    again.forEach((page, index) => expect(page).toEqual(pages[index]));
    const shared = "# 同时打开同一篇\n\n" + "正文。".repeat(200);
    const same = await Promise.all(Array.from({ length: 5 }, () => renderMarkdown(shared, undefined, { wait: true })));
    expect(new Set(same.map(page => page.html)).size).toBe(1);
  });
  it("后台预览的块带源码行号，公开渲染不带", async () => {
    const source = [
      "# 标题", "", "第一段", "第二行", "", "- 甲", "- 乙", "", "> 引用", "", "```ts", "const a = 1;", "```", "",
      "$$", "x^2", "$$", "", "![图](https://example.test/a.jpg \"图注\")", "", "| a | b |", "| - | - |", "| 1 | 2 |", "", "---", "", "最后一段"
    ].join("\n");
    const preview = (await renderMarkdown(source, undefined, { lines: true })).html;
    const lines = (pattern: RegExp) => [...preview.matchAll(pattern)].map(match => Number(match[1]));
    expect(lines(/<h1 data-line="(\d+)"/g)).toEqual([1]);
    expect(lines(/<p data-line="(\d+)"/g)).toEqual([3, 27]);
    expect(lines(/<ul data-line="(\d+)"/g)).toEqual([6]);
    expect(lines(/<li data-line="(\d+)"/g)).toEqual([6, 7]);
    expect(lines(/<blockquote data-line="(\d+)"/g)).toEqual([9]);
    expect(lines(/<div class="code-block" data-line="(\d+)"/g)).toEqual([11]);
    expect(lines(/<div class="math-block" data-line="(\d+)"/g)).toEqual([15]);
    expect(preview).toMatch(/<div class="math-block" data-line="15"><span class="katex-display">/);
    expect(lines(/<figure class="figure" data-line="(\d+)"/g)).toEqual([19]);
    expect(lines(/<table data-line="(\d+)"/g)).toEqual([21]);
    expect(lines(/<hr data-line="(\d+)"/g)).toEqual([25]);
    // The same source for a reader: no lines, no wrapper, and the cache keeps the two apart.
    const page = (await renderMarkdown(source)).html;
    expect(page).not.toContain("data-line");
    expect(page).not.toContain("math-block");
    expect((await renderMarkdown(source, undefined, { lines: true })).html).toBe(preview);
  });
  it("正文和公式超限明确失败，而不是假成功", async () => {
    await expect(renderMarkdown("中".repeat(100000))).rejects.toMatchObject({ status: 413 });
    await expect(renderMarkdown(`$${"x".repeat(11000)}$`)).rejects.toMatchObject({ status: 413 });
  });
});
