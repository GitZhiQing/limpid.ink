import { expect, type Locator, type Page } from "@playwright/test";

// Guards the shared control and type scale so pages do not drift back to per-page sizes.
// Fields: 36px on desktop, 44px on narrow screens. Buttons: 28/36px desktop, 44px narrow. Text typed
// inline in a line of text (the tag input, the address, a table cell being renamed) follows that line.
// Text: token sizes only; Chinese prose and labels never below 12px.
// Focus: a field shows focus one way only, its reserved 2px border turning blue. Fields that are part of
// a larger box (the moments composer) hand that border to the box; text typed inline in a line of text
// (the article title, tags, the Markdown editor) shows none.
const allowedType = new Set(["10px", "11px", "12px", "13px", "14px", "15px", "16px", "17px", "18px", "19px", "20px", "21px", "22px", "24px", "25px", "26px", "28px"]);

async function measure(page: Page) {
  return page.evaluate(() => {
    const visible = (element: Element) => { const box = element.getBoundingClientRect(); return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden"; };
    // KaTeX sizes its glyphs relative to the body text; CodeMirror owns its gutter. Neither is UI type.
    const ignored = (element: Element) => !!element.closest(".katex, .cm-gutters");
    const ownText = (element: Element) => [...element.childNodes].filter(node => node.nodeType === 3).map(node => node.textContent ?? "").join("").trim();
    // Mono metadata (dates, slugs, paths) may use 10–11px by design.
    const mono = (element: Element) => getComputedStyle(element).fontFamily.includes("Limpid Mono");
    const texts = [...document.querySelectorAll("body *")].filter(element => visible(element) && !ignored(element) && ownText(element));
    const fields = [...document.querySelectorAll("input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=hidden]):not(.sr-only):not(.editor-title):not(.cm-textfield):not(.lk-tag-input):not(.lk-slug-input):not(.lk-cell-input), select")].filter(visible)
      .map(element => ({ name: element.getAttribute("aria-label") || (element as HTMLInputElement).name || element.tagName, height: Math.round(element.getBoundingClientRect().height) }));
    const buttons = [...document.querySelectorAll(".btn")].filter(visible).map(element => ({ name: (element as HTMLElement).innerText.trim(), height: Math.round(element.getBoundingClientRect().height) }));
    const smallChinese = texts.filter(element => !mono(element) && !element.classList.contains("pin-label") && /[\u4e00-\u9fff]/.test(ownText(element)) && parseFloat(getComputedStyle(element).fontSize) < 12)
      .map(element => ({ text: ownText(element).slice(0, 16), size: getComputedStyle(element).fontSize }));
    const sizes = [...new Set(texts.map(element => getComputedStyle(element).fontSize))];
    return { fields, buttons, smallChinese, sizes, overflow: document.documentElement.scrollWidth - innerWidth };
  });
}

const focusable = "input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=hidden]):not(.sr-only), select, textarea";
const inline = ".lk-title, .lk-tag-input, .cm-content, .cm-textfield";

/** Focus each visible field on the page (or inside `within`, such as an open popover) and check it shows
 *  focus as a 2px solid blue border and nothing else: no outline, no glow. Focus is left on the last one. */
export async function auditFocus(page: Page, where: string, within?: Locator) {
  const fields = (within ?? page).locator(focusable);
  for (let index = 0; index < await fields.count(); index++) {
    const field = fields.nth(index);
    if (!await field.isVisible() || await field.isDisabled() || await field.evaluate((element, selector) => element.matches(selector), inline)) continue;
    await field.focus();
    const ring = await field.evaluate(element => {
      const box = element.closest(".lk-composer") ?? element;
      const style = getComputedStyle(box), own = getComputedStyle(element);
      return { name: element.getAttribute("aria-label") || element.id || element.getAttribute("placeholder") || element.tagName, border: `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`, outline: own.outlineStyle, shadow: style.boxShadow };
    });
    expect(ring, `${where} field ${ring.name} focus`).toEqual({ name: ring.name, border: "2px solid rgb(29, 78, 216)", outline: "none", shadow: "none" });
  }
}

export async function auditControls(page: Page, routes: string[], widths = [1280, 390]) {
  for (const width of widths) {
    const narrow = width <= 640;
    await page.setViewportSize({ width, height: 900 });
    for (const route of routes) {
      await page.goto(route);
      await page.waitForLoadState("networkidle");
      if (!narrow) await auditFocus(page, route);
      const result = await measure(page);
      for (const field of result.fields) expect(field.height, `${route} ${width}px field ${field.name}`).toBe(narrow ? 44 : 36);
      for (const button of result.buttons) expect(narrow ? [44] : [28, 36], `${route} ${width}px button ${button.name}`).toContain(button.height);
      expect(result.smallChinese, `${route} ${width}px Chinese text below 12px`).toEqual([]);
      for (const size of result.sizes) expect(allowedType.has(size), `${route} ${width}px font size ${size}`).toBe(true);
      expect(result.overflow, `${route} ${width}px horizontal overflow`).toBeLessThanOrEqual(1);
    }
  }
}
