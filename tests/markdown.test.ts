/// <reference types="vitest/globals" />
import { parser } from "@lezer/markdown";
import { visit } from "unist-util-visit";
import { cjkEmphasis } from "../src/components/admin/editor/styled-source";
import { renderMarkdown, searchText, validateMarkdown } from "../src/server/markdown";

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
  it.each(["人类如何自处？", "继续！", "一句话。", "方法：", "“你好”", "《小王子》", "（括注）", "C++", "问题?"])("中文紧邻标点时正确加粗：%s", async text => {
    const source = `前文**${text}**在 AI 时代`;
    const rendered = await renderMarkdown(source);
    expect(rendered.html).toBe(`<p>前文<strong>${text}</strong>在 AI 时代</p>`);
    expect(searchText(source)).toBe(`前文${text}在 AI 时代`);
  });
  it("同段多个加粗片段不串联，预览和公开版保留原文边界、链接与行号", async () => {
    const source = "## 提问\n\n这种情况下，**人类如何自处？**在 AI 那里寻找**“答案”**时，读**[《小王子》](/about)**吧。";
    const expected = '这种情况下，<strong>人类如何自处？</strong>在 AI 那里寻找<strong>“答案”</strong>时，读<strong><a href="/about">《小王子》</a></strong>吧。';
    const page = await renderMarkdown(source, undefined, { lineBreaks: "strict" });
    const preview = await renderMarkdown(source, undefined, { lines: true });
    expect(page.html).toContain(`<p>${expected}</p>`);
    expect(preview.html).toContain(`<p data-line="3">${expected}</p>`);
    expect(preview.sourceHash).toBe(page.sourceHash);
    expect(searchText(source)).toContain("这种情况下，人类如何自处？在 AI 那里寻找“答案”时，读《小王子》吧。");
  });
  it("转义、行内代码、代码块和不配对的星号仍按字面显示，英文强调边界不变", async () => {
    const literal = "**人类如何自处？**在";
    const source = ["`" + literal + "`", "\\*\\*人类如何自处？\\*\\*在", "```txt\n" + literal + "\n```", "前**未闭合？在", "中文** 留空？**在", "中文**留空？ **在", "foo**bar!**baz"].join("\n\n");
    const { html } = await renderMarkdown(source);
    expect(html).not.toContain("<strong>");
    expect(html).toContain(`<code>${literal}</code>`);
    expect(html).toContain(`<p>${literal}</p>`);
    expect(html).toContain("<p>foo**bar!**baz</p>");
    expect((await renderMarkdown("前***注意！***后")).html).toBe("<p>前<em><strong>注意！</strong></em>后</p>");
  });
  it("标点仍能区分内外层强调，保留单词中的下划线和英文引号边界", async () => {
    // CommonMark 0.31.2 examples 380, 392, 395 and CJK counterparts.
    const cases = [
      ['a**"foo"**', 'a**"foo"**'],
      ["**(**foo)", "**(**foo)"],
      ['**foo "*bar*" foo**', '<strong>foo "<em>bar</em>" foo</strong>'],
      ["**外层（*内层*）**后", "<strong>外层（<em>内层</em>）</strong>后"],
      ["**甲（__乙__）**", "<strong>甲（<strong>乙</strong>）</strong>"],
      ["**“问题”**AI", "**“问题”**AI"],
      ["中__文__字与foo_bar_baz", "中__文__字与foo_bar_baz"],
      ["**推荐：**React", "<strong>推荐：</strong>React"],
      ["**问题？**\n下一行", "<strong>问题？</strong>\n下一行"]
    ];
    for (const [source, expected] of cases) {
      expect((await renderMarkdown(source, undefined, { lineBreaks: "strict" })).html, source).toBe(`<p>${expected}</p>`);
    }
  });
  it("加粗后紧接半角冒号属于正文，仍支持链接，图片指令只在块中生效", async () => {
    const source = "**提示**:请读[说明](/about)，再看**《示例》**。";
    expect((await renderMarkdown(source)).html).toBe('<p><strong>提示</strong>:请读<a href="/about">说明</a>，再看<strong>《示例》</strong>。</p>');
    expect(searchText(source)).toBe("提示:请读说明，再看《示例》。");
    expect((await renderMarkdown("・**㋐**:選択肢１つ目")).html).toBe("<p>・<strong>㋐</strong>:選択肢１つ目</p>");
    // CommonMark 0.31.2 example 609: a one-letter scheme is ordinary text.
    expect(searchText("<m:abc>")).toBe("<m:abc>");
    expect((await renderMarkdown("<m:abc>")).html).not.toContain("<a ");
    expect((await renderMarkdown('正文:image{src="/media/abc"}')).html).not.toContain("<img");
    expect(() => validateMarkdown('::unknown{src="/media/abc"}')).toThrow("图片指令");
  });
  it("编辑器与服务端的强调层级和源码偏移一致，含扩展汉字、变体选择符和非基本平面符号", () => {
    const editor = parser.configure(cjkEmphasis);
    type Span = [string, number | undefined, number | undefined];
    const inputs = [
      "情况下，**人类如何自处？**在 AI 时代", "读**《书》**和**“文章”**时", "中文**C++**编程",
      "前***注意！***后", "**外层（*内层*）**后", "中__文__字", "a**\"foo\"**", "读**[《书》](/about)**时",
      "𠮷**(姓氏)**在", "大塚\uFE00**(注)**后", "禰\u{E0100}**(注)**后", "例**字”**\u{1F600}a",
      "aa**\u{1F600}字**。", "a\u{1F600}__a字__。", "`**原样？**在`", "前\\*\\*不加粗？\\*\\*后"
    ];
    for (const source of inputs) {
      const expected: Span[] = [], actual: Span[] = [];
      visit(validateMarkdown(source), node => {
        if (node.type === "strong" || node.type === "emphasis") expected.push([node.type, node.position?.start.offset, node.position?.end.offset]);
      });
      editor.parse(source).iterate({ enter(node) {
        if (node.name === "StrongEmphasis" || node.name === "Emphasis") actual.push([node.name === "StrongEmphasis" ? "strong" : "emphasis", node.from, node.to]);
      } });
      expect(actual, source).toEqual(expected);
    }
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
    expect(lines(/<p data-line="(\d+)"/g)).toEqual([3, 4, 27]);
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
  it("默认模式把单换行拆成有段距的段落，显式硬换行仍是段内换行，预览行号与公开版一致", async () => {
    const source = "测试文本\r\n**第二行**\n第三行\n\n下一段  \n强制换行\\\n末尾";
    const [standard, preserved] = await Promise.all([
      renderMarkdown(source, undefined, { lineBreaks: "strict" }), renderMarkdown(source, undefined, { lineBreaks: "preserve" })
    ]);
    expect(preserved.sourceHash).toBe(standard.sourceHash);
    expect(standard.html.match(/<br>/g)).toHaveLength(2);
    expect(standard.html.match(/<p>/g)).toHaveLength(2);
    expect(preserved.html.match(/<br>/g)).toHaveLength(2);
    expect(preserved.html.match(/<p>/g)).toHaveLength(4);
    expect(preserved.html).not.toMatch(/测试文本<br>/);
    expect(preserved.html).toMatch(/<p>测试文本<\/p>\s*<p><strong>第二行<\/strong><\/p>\s*<p>第三行<\/p>/);
    expect(preserved.html).toMatch(/<p>下一段<br>\s*强制换行<br>\s*末尾<\/p>/);
    expect(preserved.html).not.toContain("data-line");
    const preview = await renderMarkdown(source, undefined, { lineBreaks: "preserve", lines: true });
    expect(preview.html).toContain('<p data-line="1">测试文本</p>');
    expect(preview.html).toContain('<p data-line="2"><strong>第二行</strong></p>');
    expect(preview.html).toContain('<p data-line="3">第三行</p>');
    expect(preview.html).toContain('<p data-line="5">下一段');
    expect(preview.html.replace(/ data-line="\d+"/g, "")).toEqual(preserved.html);
    expect((await renderMarkdown(source, undefined, { lineBreaks: "strict", lines: true })).html.match(/<br>/g)).toHaveLength(2);
    expect(await renderMarkdown(source)).toEqual(preserved);
  });
  it("默认模式只拆正文段落：引用内同样分段，列表项与脚注保持块内换行，代码、表格、公式和图组不受影响", async () => {
    const blocks = ["```txt\nline 1\nline 2\n```", "`code\nspan`", "| 一 | 二 |\n| --- | --- |\n| 甲 | 乙 |", "$$\na +\nb\n$$", ':::gallery{columns="2"}\n::image{src="https://example.test/a.jpg"}\n\n::image{src="https://example.test/b.jpg"}\n:::'].join("\n\n");
    expect((await renderMarkdown(blocks, undefined, { lineBreaks: "strict" })).html).toBe((await renderMarkdown(blocks)).html);
    const prose = (await renderMarkdown("> 甲\n> 乙\n\n- 一\n  二\n- 三", undefined, { lineBreaks: "preserve" })).html;
    expect(prose).toMatch(/<blockquote>\s*<p>甲<\/p>\s*<p>乙<\/p>\s*<\/blockquote>/);
    expect(prose.match(/<br>/g)).toHaveLength(1);
    expect(prose.match(/<li>/g)).toHaveLength(2);
    const footnote = (await renderMarkdown("正文[^1]\n\n[^1]: 脚注一\n    脚注二")).html;
    expect(footnote).toContain("脚注一<br>");
    expect(footnote.match(/<p>脚注一/g)).toHaveLength(1);
    const nested = (await renderMarkdown("普通**加粗\n跨行**继续\n下一段")).html;
    expect(nested).toMatch(/<p>普通<strong>加粗<br>\s*跨行<\/strong>继续<\/p>\s*<p>下一段<\/p>/);
  });
  it("正文和公式超限明确失败，而不是假成功", async () => {
    await expect(renderMarkdown("中".repeat(100000))).rejects.toMatchObject({ status: 413 });
    await expect(renderMarkdown(`$${"x".repeat(11000)}$`)).rejects.toMatchObject({ status: 413 });
  });
  it("为顶层 h2 生成稳定、去重且带安全前缀的锚点并收集目录，脚注链接与回跳目标对得上", async () => {
    const source = "## 为什么 LIKE 撑到最后\n\n正文[^1]。\n\n[^1]: 脚注里的 `code`。\n\n## 重复\n\n## 重复\n\n## Why Mixed-Case?\n\n## <b>不执行</b> 原始 HTML";
    const { html, toc } = await renderMarkdown(source);
    expect(toc.map(item => item.text)).toEqual(["为什么 LIKE 撑到最后", "重复", "重复", "Why Mixed-Case?", "不执行 原始 HTML"]);
    expect(toc.map(item => item.id)).toEqual(["sec-为什么-like-撑到最后", "sec-重复", "sec-重复-2", "sec-why-mixed-case", "sec-不执行-原始-html"]);
    for (const item of toc) expect(html).toContain(`<h2 id="${item.id}">`);
    expect(html).toContain('<a href="#fn-1" id="fnref-1" data-footnote-ref');
    expect(html).toContain('<li id="fn-1">');
    expect(html).toContain('href="#fnref-1"');
    expect(html).not.toContain("user-content");
    expect(html).not.toContain("<b>");
    expect(toc.some(item => item.text === "Footnotes")).toBe(false);
    // Preview keeps the ids and lines apart, and the same source always yields the same toc.
    const preview = await renderMarkdown(source, undefined, { lines: true });
    expect(preview.toc).toEqual(toc);
    expect(preview.html).toMatch(/<h2 data-line="1" id="sec-为什么-like-撑到最后">/);
    expect((await renderMarkdown(source)).toc).toEqual(toc);
  });
  it("代码块标出语言：无语言与 text 块为 text，复制按钮带复制/对勾图标和两行反馈文字", async () => {
    const { html } = await renderMarkdown("```\nplain\n```\n\n```TypeScript\nconst a = 1;\n```");
    expect(html).toContain('<div class="code-block" data-lang="text">');
    expect(html).toContain('<span class="code-lang">text</span>');
    expect(html).toContain('<div class="code-block" data-lang="TypeScript">');
    expect(html).toContain('<button type="button" class="code-copy" data-code-copy="" aria-label="复制代码">');
    expect(html).toContain('class="icon-copy"');
    expect(html).toContain('class="icon-check"');
    expect(html).toContain('<span class="copy-line">复制</span><span class="copy-line">已复制</span>');
  });
});
