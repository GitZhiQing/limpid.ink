import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { auditControls } from "./control-audit";
import { createArticle, origin, publishArticle, session } from "./support";

// Enough filler between sections that each heading can scroll to the top while the next one stays below.
const filler = "这一段只是把文章撑长，便于逐个二级标题滚动，观察目录当前项与蓝色进度线的位置。";
const section = (title: string, body: string[]) => [`## ${title}`, "", ...body.flatMap(line => [line, ""])].join("\n");
const markdown = [
  "开头段落[^1]。", "",
  section("第一节 起点", ["第一节正文，含 `inline`。", "#### 四级小标题", "四级小标题下的一段说明。", "```", "SELECT 1;", "```", filler, filler]),
  section("第二节 代码", ["```TypeScript", "const answer = 42;", "```", filler, filler]),
  section("第三节 小结", ["小结正文[^2]。", filler, filler, filler, filler, filler, filler]),
  section("第四节 收尾", ["收尾正文。", filler, filler, filler, filler, filler]),
  "[^1]: 第一条脚注，含 `code`。", "", "[^2]: 第二条脚注。"
].join("\n");

test("阅读细节：无衬线层级、目录轨道、h2 发丝线、代码块语言与复制、脚注回跳高亮和 150ms 颜色过渡", async ({ page, context }) => {
  test.setTimeout(120000);
  await session(context);
  const slug = `reading-${randomUUID().slice(0, 8)}`;
  await publishArticle(context.request, await createArticle(context.request, { title: `阅读细节 ${slug}`, slug, markdown }));
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });

  // The contents travel in the server HTML; only the scroll spy needs script.
  const raw = await (await context.request.get(`${origin}/posts/${slug}`)).text();
  expect(raw).toContain('class="toc-side"');
  expect(raw).toContain('class="toc-inline"');

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/posts/${slug}`);
  await expect(page.getByRole("navigation", { name: "博客导航" }).locator("a[aria-current]")).toHaveCount(0);

  // The edit grid is sans throughout: brand, article title, body, meta and contents share the same
  // type family; only code and dates switch to mono.
  const families = await page.evaluate(() => {
    const family = (selector: string) => getComputedStyle(document.querySelector(selector)!).fontFamily;
    return {
      brand: family(".brand-name"), articleTitle: family(".article-title"), section: family(".prose > h2"),
      body: family(".prose"), meta: family(".article-meta"), h4: family(".prose > h4"), toc: family(".toc-side a"),
      h4Weight: getComputedStyle(document.querySelector(".prose > h4")!).fontWeight
    };
  });
  for (const sans of [families.brand, families.articleTitle, families.section, families.body, families.meta, families.h4, families.toc]) {
    expect(sans).toContain("Limpid Sans SC");
    expect(sans).not.toContain("Limpid Serif SC");
  }
  expect(families.h4Weight).toBe("600");

  // Wide screens: rail beside the paper; the inline block is hidden. Each h2 has a `sec-` id.
  const side = page.locator(".toc-side");
  await expect(side).toBeVisible();
  await expect(page.locator(".toc-inline")).toBeHidden();
  const links = side.locator("li a");
  await expect(links).toHaveText(["第一节 起点", "第二节 代码", "第三节 小结", "第四节 收尾"]);
  const headingIds = await page.locator(".prose > h2").evaluateAll(items => items.map(item => item.id));
  expect(headingIds.every(id => id.startsWith("sec-"))).toBe(true);
  expect(await links.evaluateAll(items => items.map(item => item.getAttribute("href")))).toEqual(headingIds.map(id => `#${id}`));
  await expect(side.locator("li").first()).toHaveAttribute("data-state", "current");

  // h2 hairline and the 150ms colour easing (geometry stays put).
  expect(await page.locator(".prose > h2").first().evaluate(element => {
    const style = getComputedStyle(element);
    return `${style.borderBottomWidth} ${style.borderBottomStyle} ${style.borderBottomColor}|${style.paddingBottom}`;
  })).toBe("1px solid rgb(229, 229, 229)|8px");
  expect(await page.locator(".navigation a").first().evaluate(element => getComputedStyle(element).transitionDuration)).toContain("0.15s");
  expect(await page.locator(".prose a").first().evaluate(element => getComputedStyle(element).transitionProperty)).toContain("text-decoration-color");

  // Scroll spy: active item and blue progress follow the section, and return to the top at scroll 0.
  await links.nth(2).click();
  await expect.poll(async () => side.locator("li").nth(2).getAttribute("data-state")).toBe("current");
  await expect(side.locator("li").nth(2).locator("a")).toHaveAttribute("aria-current", "location");
  await expect.poll(() => page.locator(".toc-progress").evaluate(element => parseFloat(getComputedStyle(element).height))).toBeGreaterThan(0);
  await links.nth(3).click();
  await expect.poll(async () => side.locator("li").nth(3).getAttribute("data-state")).toBe("current");
  await page.locator(".reader-scroll").evaluate(element => { element.scrollTop = 0; });
  await expect.poll(async () => side.locator("li").first().getAttribute("data-state")).toBe("current");
  expect(await side.locator("li").first().locator("a").getAttribute("aria-current")).toBe("location");

  // Code blocks: text blocks float the copy button and hide the bar; language labels render lowercase.
  const plain = page.locator('.prose .code-block[data-lang="text"]');
  await expect(plain).toHaveCount(1);
  expect(await plain.locator(".code-toolbar").evaluate(element => getComputedStyle(element).position)).toBe("absolute");
  await expect(plain.locator(".code-lang")).toBeHidden();
  const typed = page.locator('.prose .code-block[data-lang="TypeScript"]');
  await expect(typed).toHaveCount(1);
  expect(await typed.evaluate(element => getComputedStyle(element).borderRadius)).toBe("6px");
  expect(await typed.locator(".code-lang").evaluate(element => ({ text: element.textContent, transform: getComputedStyle(element).textTransform }))).toEqual({ text: "TypeScript", transform: "lowercase" });
  const copy = typed.locator("button[data-code-copy]");
  await expect(copy).toHaveText("");
  await expect(copy).toHaveAttribute("aria-label", "复制代码");
  await expect(copy.locator(".icon-copy").first()).toBeVisible();
  await expect(copy.locator(".icon-check")).toBeHidden();
  await copy.click();
  await expect(copy).toHaveAttribute("data-copied", "");
  await expect(copy).toHaveAttribute("aria-label", "已复制代码");
  await expect(copy.locator(".icon-check")).toBeVisible();
  await expect(copy.locator(".icon-copy").first()).toBeHidden();
  await expect(copy).not.toHaveAttribute("data-copied", "", { timeout: 3500 });
  await expect(copy).toHaveAttribute("aria-label", "复制代码");

  // Footnotes: muted block closed by a hairline; references and back-references reach their targets
  // and flash them briefly.
  await expect(page.locator(".footnotes")).toHaveCSS("font-size", "13px");
  await page.locator(".prose a[data-footnote-ref]").first().click();
  await expect(page).toHaveURL(/#fn-1$/);
  await expect(page.locator("#fn-1")).toHaveClass(/is-target/);
  await page.locator("#fn-1 a[data-footnote-backref]").click();
  await expect(page).toHaveURL(/#fnref-1$/);
  expect(await page.locator("#fnref-1").evaluate(element => element.closest("sup")?.classList.contains("is-target") ?? false)).toBe(true);

  // "Back to top" scrolls the reading container, not the (fixed) window.
  const reader = page.locator(".reader-scroll");
  await reader.evaluate(element => { element.scrollTop = element.scrollHeight; });
  expect(await reader.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await page.locator(".article-top").click();
  await expect.poll(() => reader.evaluate(element => element.scrollTop)).toBeLessThanOrEqual(1);

  // Shared audit: control sizes, focus visibility, public semantic roles and overflow stay in the system.
  await auditControls(page, [`/posts/${slug}`], [1280, 390]);

  // Narrow screens: the rail gives way to a collapsed "目录" above the title; picking a link folds it.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/posts/${slug}`);
  await expect(page.locator(".toc-side")).toBeHidden();
  const inline = page.locator(".toc-inline");
  await expect(inline).toBeVisible();
  await expect(inline.locator("summary")).toContainText("目录");
  const closedInline = (await inline.locator("summary").boundingBox())!;
  await inline.locator("summary").click();
  await expect(inline).toHaveAttribute("open", "");
  const openInline = (await inline.locator("summary").boundingBox())!;
  expect(Math.abs(openInline.y - closedInline.y)).toBeLessThanOrEqual(0.5);
  await expect(inline.locator("li")).toHaveCount(4);
  await inline.locator("a").nth(1).click();
  await expect.poll(async () => inline.evaluate(element => (element as HTMLDetailsElement).open)).toBe(false);
  await expect.poll(() => page.evaluate(() => decodeURIComponent(location.hash))).toBe(`#${headingIds[1]}`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});
