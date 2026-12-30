import { expect, type Locator, type Page } from "@playwright/test";

// Guards the shared control and type scale so pages do not drift back to per-page sizes.
// Fields: 36px desktop, 44px narrow/touch. Buttons (.btn): 32 or 36px desktop, 44px narrow. Text typed
// inline in a line of text (tag input, address, table cell being renamed) follows that line.
// Text: token sizes only; Chinese prose and labels never below 12px.
// Directions: line icons, never arrow characters; a direction link underlines its words only, an admin
// button with a direction shows a background instead (auditArrows).
// Focus: every field must visibly change its border, outline or ring when focused. Public and admin
// share the same focus language now (a blue ring around controls, not a dotted underline).
const allowedType = new Set(["10px", "11px", "12px", "13px", "14px", "15px", "16px", "17px", "18px", "19px", "20px", "21px", "22px", "24px", "25px", "26px", "28px", "30px", "32px", "34px", "36px", "38px", "42px", "44px", "46px", "48px", "52px", "56px", "64px"]);

async function measure(page: Page) {
  return page.evaluate(() => {
    const visible = (element: Element) => { const box = element.getBoundingClientRect(); return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden"; };
    // KaTeX sizes its glyphs relative to the body text; CodeMirror owns its gutter. Neither is UI type.
    const ignored = (element: Element) => !!element.closest(".katex, .cm-gutters");
    const ownText = (element: Element) => [...element.childNodes].filter(node => node.nodeType === 3).map(node => node.textContent ?? "").join("").trim();
    // Mono metadata (dates, slugs, paths) may use 10–11px by design.
    const mono = (element: Element) => getComputedStyle(element).fontFamily.includes("Limpid Mono") || getComputedStyle(element).fontFamily.includes("Geist Mono");
    const texts = [...document.querySelectorAll("body *")].filter(element => visible(element) && !ignored(element) && ownText(element));
    const fields = [...document.querySelectorAll("input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=hidden]):not(.sr-only):not(.editor-title):not(.cm-textfield):not(.lk-tag-input):not(.lk-slug-input):not(.lk-cell-input), select")].filter(visible)
      .map(element => ({ name: element.getAttribute("aria-label") || (element as HTMLInputElement).name || element.tagName, height: Math.round(element.getBoundingClientRect().height) }));
    const buttons = [...document.querySelectorAll(".btn")].filter(visible).map(element => ({ name: (element as HTMLElement).innerText.trim(), height: Math.round(element.getBoundingClientRect().height) }));
    const smallChinese = texts.filter(element => !mono(element) && /[\u4e00-\u9fff]/.test(ownText(element)) && parseFloat(getComputedStyle(element).fontSize) < 12)
      .map(element => ({ text: ownText(element).slice(0, 16), size: getComputedStyle(element).fontSize }));
    const sizes = [...new Set(texts.map(element => getComputedStyle(element).fontSize))];
    // What the three semantic roles resolve to after theme + surface scoping. Public pages must stay
    // neutral/blue; admin pages are allowed functional red, green and amber.
    const probe = document.createElement("span");
    document.body.append(probe);
    const semantic = Object.fromEntries(["success", "warning", "danger"].map(name => {
      probe.style.color = `var(--${name})`;
      return [name, getComputedStyle(probe).color];
    }));
    probe.remove();
    return { fields, buttons, smallChinese, sizes, semantic, overflow: document.documentElement.scrollWidth - innerWidth };
  });
}

const focusable = "input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=hidden]):not(.sr-only), select, textarea";
const inline = ".lk-title, .lk-tag-input, .cm-content, .cm-textfield, .lk-slug-input, .lk-cell-input";
type FocusStyle = { border: string; outline: string; shadow: string };

async function focusStyle(locator: Locator) {
  return locator.evaluate(element => {
    const box = element.closest(".lk-composer") ?? element;
    const style = getComputedStyle(box), own = getComputedStyle(element);
    return {
      border: `${style.borderTopWidth} ${style.borderTopColor}|${own.borderTopWidth} ${own.borderTopColor}`,
      outline: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}|${own.outlineStyle} ${own.outlineWidth} ${own.outlineColor}`,
      shadow: `${style.boxShadow}|${own.boxShadow}`
    } satisfies FocusStyle;
  });
}

/** Focus each visible field on the page (or inside `within`, such as an open popover) and check it
 *  visibly changes its border, outline or ring. Focus is left on the last one. */
export async function auditFocus(page: Page, where: string, within?: Locator) {
  const fields = (within ?? page).locator(focusable);
  for (let index = 0; index < await fields.count(); index++) {
    const field = fields.nth(index);
    if (!await field.isVisible() || await field.isDisabled() || await field.evaluate((element, selector) => element.matches(selector), inline)) continue;
    const box = field.locator("xpath=ancestor-or-self::*[contains(concat(' ', normalize-space(@class), ' '), ' lk-composer ')][1]");
    const target = await box.count() ? box.first() : field;
    // Some composers autofocus their textarea and some inline forms close when a field loses focus, so
    // never blur a field just to measure it: if it is already focused, check its visible treatment as-is.
    const wasFocused = await field.evaluate(element => element === document.activeElement);
    const before = wasFocused ? null : await focusStyle(field);
    if (!wasFocused) {
      await field.focus();
      // Fields animate their border and fill; measure the settled state rather than the first frame.
      await field.evaluate(async element => {
        await Promise.all(element.getAnimations().map(animation => animation.finished.catch(() => undefined)));
      });
    }
    const after = await focusStyle(field);
    const changed = wasFocused || before?.border !== after.border || before?.outline !== after.outline || before?.shadow !== after.shadow;
    const name = await field.getAttribute("aria-label") || await field.getAttribute("placeholder") || await field.getAttribute("id") || await field.evaluate(el => el.tagName);
    expect(changed, `${where} field ${name} focus changes border, outline or ring`).toBe(true);
    const visibleRing = await target.evaluate(element => {
      const style = getComputedStyle(element);
      return style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0
        || style.boxShadow !== "none"
        || (parseFloat(style.borderTopWidth) >= 2 && style.borderTopColor !== "rgba(0, 0, 0, 0)");
    });
    expect(visibleRing, `${where} field ${name} has a visible focus treatment`).toBe(true);
  }
}

// Arrow characters drawn as text. Directions are line icons (components/icon.tsx); a character's look
// depends on the font that happens to have it and it takes part in the text's underline.
const arrows = /[←→↗↖↘↙⟵⟶‹›«»]/;
const directed = ".arrow-link, .lk-nav";

/** No arrow characters in what the page shows, and every link or button with a direction, hovered,
 *  draws at most one underline, under its words only: none in the admin, where hover is a background. */
export async function auditArrows(page: Page, where: string) {
  const shown = await page.evaluate(pattern => {
    const found: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement, box = parent?.getBoundingClientRect();
      if (!parent || !box || !box.width || parent.closest("script, style, .cm-content, .prose, [hidden]")) continue;
      if (new RegExp(pattern).test(node.textContent ?? "")) found.push((node.textContent ?? "").trim().slice(0, 20));
    }
    return found;
  }, arrows.source);
  expect(shown, `${where} arrow characters on screen`).toEqual([]);
  const links = page.locator(directed);
  for (let index = 0; index < await links.count(); index++) {
    const link = links.nth(index);
    if (!await link.isVisible() || await link.evaluate(element => getComputedStyle(element).visibility === "hidden" || (element as HTMLButtonElement).disabled)) continue;
    await link.hover();
    const drawn = await link.evaluate(element => [element, ...element.querySelectorAll("*")]
      .filter(node => getComputedStyle(node).textDecorationLine.includes("underline") && getComputedStyle(node).textDecorationColor !== "rgba(0, 0, 0, 0)")
      .map(node => ({ text: node.textContent?.trim() ?? "", icon: !!node.querySelector("svg") || node.tagName.toLowerCase() === "svg" })));
    const name = (await link.textContent())?.trim() || await link.getAttribute("aria-label") || "";
    if (await link.evaluate(element => element.classList.contains("lk-nav"))) expect(drawn, `${where} 「${name}」 hovered: no underline`).toEqual([]);
    else {
      expect(drawn.length, `${where} 「${name}」 hovered: one underline`).toBeLessThanOrEqual(1);
      expect(drawn.every(line => !line.icon), `${where} 「${name}」 hovered: the icon is not underlined`).toBe(true);
    }
  }
  await page.mouse.move(0, 0);
}

/** Keyboard focus on public links and buttons must be visible through an outline, a ring or an
 *  underline. Hover backgrounds are allowed now; the old dotted-underline-only rule is gone. */
export async function auditReadingControls(page: Page, where: string) {
  const targets = page.locator(".owner-bar a, .site-header a, .site-header button, main a, main button:not(.image-trigger)");
  const seen = new Set<string>();
  for (let index = 0; index < await targets.count(); index++) {
    const target = targets.nth(index);
    if (!await target.isVisible() || await target.isDisabled().catch(() => false)) continue;
    const kind = await target.evaluate(element => `${element.tagName}.${element.className}`);
    if (seen.has(kind)) continue;
    seen.add(kind);
    const name = ((await target.textContent()) ?? "").trim().slice(0, 12) || await target.getAttribute("aria-label") || kind;
    // Keyboard focus, so :focus-visible applies.
    await target.focus(); await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Tab");
    const focus = await target.evaluate(element => {
      const style = getComputedStyle(element);
      return {
        focused: element === document.activeElement,
        visible: (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0) || style.boxShadow !== "none" || style.textDecorationLine.includes("underline")
      };
    });
    if (!focus.focused) continue;
    expect(focus.visible, `${where} 「${name}」 keyboard focus is visible`).toBe(true);
  }
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

export async function auditControls(page: Page, routes: string[], widths = [1280, 390]) {
  for (const width of widths) {
    const narrow = width <= 640;
    await page.setViewportSize({ width, height: 900 });
    for (const route of routes) {
      await page.goto(route);
      await page.waitForLoadState("networkidle");
      if (!narrow) {
        await auditFocus(page, route); await auditArrows(page, route);
        if (!route.startsWith("/admin")) await auditReadingControls(page, route);
      }
      const result = await measure(page);
      for (const field of result.fields) expect(field.height, `${route} ${width}px field ${field.name}`).toBe(narrow ? 44 : 36);
      for (const button of result.buttons) expect(narrow ? [44] : [32, 36], `${route} ${width}px button ${button.name} (${button.height}px)`).toContain(button.height);
      expect(result.smallChinese, `${route} ${width}px Chinese text below 12px`).toEqual([]);
      for (const size of result.sizes) expect(allowedType.has(size), `${route} ${width}px font size ${size}`).toBe(true);
      expect(result.overflow, `${route} ${width}px horizontal overflow`).toBeLessThanOrEqual(1);
      const blue = "rgb(10, 122, 255)", paleBlue = "rgb(90, 165, 255)", ink = "rgb(10, 10, 10)", paleInk = "rgb(245, 245, 245)";
      if (!route.startsWith("/admin")) {
        expect([ink, paleInk], `${route} danger is neutral on the public surface`).toContain(result.semantic.danger);
        expect([blue, paleBlue], `${route} success is the accent on the public surface`).toContain(result.semantic.success);
        expect([ink, paleInk], `${route} warning is neutral on the public surface`).toContain(result.semantic.warning);
      } else {
        expect(result.semantic.danger, `${route} admin danger is functional red`).not.toBe(ink);
      }
    }
  }
}
