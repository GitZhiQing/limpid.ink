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
  it("正文和公式超限明确失败，而不是假成功", async () => {
    await expect(renderMarkdown("中".repeat(100000))).rejects.toMatchObject({ status: 413 });
    await expect(renderMarkdown(`$${"x".repeat(11000)}$`)).rejects.toMatchObject({ status: 413 });
  });
});
