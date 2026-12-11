import { expect, test, type BrowserContext, type Locator } from "@playwright/test";
import { randomUUID } from "node:crypto";
import path from "node:path";
import sharp from "sharp";
import { openDatabase } from "../../src/server/db";
import { createAuthentication } from "../../src/server/auth";
import { readConfig } from "../../src/server/config";

const origin = "http://127.0.0.1:3100";
async function session(context: BrowserContext) {
  const database = openDatabase(process.env.E2E_DATABASE_PATH!);
  try {
    const config = readConfig({ APP_URL: origin, DATABASE_PATH: process.env.E2E_DATABASE_PATH, AUTH_SECRET: process.env.E2E_AUTH_SECRET });
    const response = await createAuthentication(database, config).handler(new Request(`${origin}/api/auth/sign-in/email`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD }) }));
    for (const cookie of response.headers.getSetCookie()) { const first = cookie.split(";")[0], equal = first.indexOf("="); await context.addCookies([{ name: first.slice(0, equal), value: first.slice(equal + 1), url: origin, httpOnly: true, sameSite: "Lax" }]); }
  } finally { database.sqlite.close(); }
}
type Payload = { name: string; type: string; bytes: number[] };
const payload = async (name: string, type: string, bytes: Buffer): Promise<Payload> => ({ name, type, bytes: [...bytes] });

// Real clipboard and drag events carrying real image bytes, as a screenshot paste or a file drop does.
async function paste(target: Locator, files: Payload[], text = "") {
  await target.evaluate((element, { files, text }) => {
    const data = new DataTransfer();
    for (const file of files) data.items.add(new File([new Uint8Array(file.bytes)], file.name, { type: file.type }));
    if (text) data.setData("text/plain", text);
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, { files, text });
}
async function drop(target: Locator, files: Payload[], point?: { x: number; y: number }) {
  const box = (await target.boundingBox())!;
  const at = point ?? { x: box.x + box.width / 2, y: box.y + Math.min(box.height / 2, 60) };
  await target.evaluate((element, { files, at }) => {
    const data = new DataTransfer();
    for (const file of files) data.items.add(new File([new Uint8Array(file.bytes)], file.name, { type: file.type }));
    const fire = (type: string) => element.dispatchEvent(new DragEvent(type, { dataTransfer: data, clientX: at.x, clientY: at.y, bubbles: true, cancelable: true }));
    fire("dragenter"); fire("dragover"); fire("drop");
  }, { files, at });
}
async function draft(context: BrowserContext, id: string) { return (await (await context.request.get(`/api/admin/posts/${id}`)).json()).draft as { markdown: string }; }

test("编辑区与小记直接粘贴、拖入图片，上传完成后才进入草稿", async ({ page, context }) => {
  test.setTimeout(150000);
  await session(context);
  const faults: string[] = []; page.on("pageerror", error => faults.push(error.message));
  const suffix = randomUUID().slice(0, 8);
  const screenshot = await payload("image.png", "image/png", await sharp({ create: { width: 900, height: 600, channels: 4, background: { r: 40, g: 90, b: 160, alpha: 1 } } }).png().toBuffer());
  const photo = await payload(`窗外-${suffix}.jpg`, "image/jpeg", await sharp({ create: { width: 800, height: 1000, channels: 3, background: { r: 160, g: 120, b: 80 } } }).jpeg().toBuffer());
  const second = await payload(`桌面-${suffix}.png`, "image/png", await sharp({ create: { width: 640, height: 640, channels: 3, background: { r: 90, g: 140, b: 90 } } }).png().toBuffer());
  // AVIF is not accepted by the server; the browser re-encodes it before upload.
  const avif = await payload(`远山-${suffix}.avif`, "image/avif", await sharp({ create: { width: 500, height: 400, channels: 3, background: { r: 200, g: 200, b: 230 } } }).avif().toBuffer());

  const created = await (await context.request.post("/api/admin/posts", { headers: { Origin: origin }, data: {} })).json();
  await page.goto(`/admin/posts/${created.id}/edit`);
  const editor = page.locator(".cm-content");
  await editor.click();
  await page.keyboard.type("第一段文字");

  // 1. A screenshot pasted mid-text: a card shows progress, publishing waits, and only the finished image
  //    Markdown — never a placeholder — reaches the saved draft.
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/admin/media", async route => { if (route.request().method() === "POST") await held; await route.continue(); });
  await paste(editor, [screenshot]);
  const card = page.locator(".cm-image-upload");
  await expect(card).toBeVisible();
  await expect(card).toContainText("粘贴图片-");
  await expect(page.getByRole("button", { name: "发布", exact: true })).toBeDisabled();
  await expect(page.locator(".upload-pending")).toContainText("图片上传中");
  await page.keyboard.type("，继续写");
  await expect.poll(async () => (await draft(context, created.id)).markdown, { timeout: 10000 }).toBe("第一段文字，继续写");
  release();
  await expect(card).toHaveCount(0, { timeout: 20000 });
  await page.unroute("**/api/admin/media");
  await expect.poll(async () => (await draft(context, created.id)).markdown, { timeout: 10000 }).toMatch(/^第一段文字，继续写\n\n!\[\]\(\/media\/[0-9a-f-]{36}\)\n\n$/);
  await expect(page.getByRole("button", { name: "发布", exact: true })).toBeEnabled();
  await expect(page.locator(".preview-shell .prose img")).toHaveCount(1);
  const pasted = (await (await context.request.get("/api/admin/media?q=粘贴图片")).json()).items[0];
  // A pasted image is stored as WebP; dropped files (below) keep their own format.
  expect(pasted.originalName).toMatch(/^粘贴图片-\d{8}-\d{6}\.webp$/);
  expect(pasted.mime).toBe("image/webp");

  // 2. Text copied from Word or a web page (text plus a rendered picture) pastes as text, not an upload.
  await page.keyboard.press("ControlOrMeta+End");
  await paste(editor, [screenshot], "从网页复制的一句话");
  await expect(editor).toContainText("从网页复制的一句话");
  await expect(card).toHaveCount(0);

  // 3. Two files dropped together become one gallery, and an AVIF file is converted before upload.
  await page.keyboard.press("Enter");
  await drop(editor, [photo, second], undefined);
  await expect(card).toContainText("2 张图片");
  await expect.poll(async () => (await draft(context, created.id)).markdown, { timeout: 20000 }).toContain(':::gallery{columns="2"}');
  await drop(editor, [avif]);
  await expect.poll(async () => (await draft(context, created.id)).markdown.match(/\/media\//g)?.length ?? 0, { timeout: 20000 }).toBe(4);
  const converted = (await (await context.request.get(`/api/admin/media?q=${encodeURIComponent(`远山-${suffix}`)}`)).json()).items[0];
  expect(converted.originalName).toBe(`远山-${suffix}.webp`);
  expect(converted.mime).toBe("image/webp");
  await page.screenshot({ path: path.resolve(".test-data", "paste-images-editor.png") });

  // 4. A failed upload says why and offers retry; cancelling removes it without touching the text.
  const before = (await draft(context, created.id)).markdown;
  await page.route("**/api/admin/media", route => route.request().method() === "POST" ? route.abort("failed") : route.continue());
  await paste(editor, [second]);
  await expect(card).toContainText("上传失败");
  await expect(card.getByRole("button", { name: "重试" })).toBeVisible();
  await page.screenshot({ path: path.resolve(".test-data", "paste-images-failed.png") });
  await page.unroute("**/api/admin/media");
  await card.getByRole("button", { name: "移除" }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByRole("button", { name: "发布", exact: true })).toBeEnabled();
  expect((await draft(context, created.id)).markdown).toBe(before);

  // 5. Moments: paste a screenshot into the text box and drop a photo onto the composer. Both show
  //    progress in the image list, saving waits for them, and they save in the order they were added.
  await page.goto("/admin/moments");
  await page.getByRole("button", { name: "写小记", exact: true }).click();
  const note = page.getByRole("textbox", { name: "小记文字", exact: true });
  await note.fill(`粘贴图片的小记 ${suffix}`);
  let releaseMoment!: () => void;
  const heldMoment = new Promise<void>(resolve => { releaseMoment = resolve; });
  await page.route("**/api/admin/media", async route => { if (route.request().method() === "POST") await heldMoment; await route.continue(); });
  await paste(note, [screenshot]);
  await expect(page.locator(".moment-image-pending")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "保存草稿", exact: true })).toBeDisabled();
  await expect(note).toHaveValue(`粘贴图片的小记 ${suffix}`);
  releaseMoment();
  await expect(page.locator(".moment-image-pending")).toHaveCount(0, { timeout: 20000 });
  await page.unroute("**/api/admin/media");
  await drop(page.locator(".moment-compose"), [photo]);
  await expect(page.locator(".moment-image-edit:not(.moment-image-pending)")).toHaveCount(2, { timeout: 20000 });
  await page.getByRole("textbox", { name: "第2张描述", exact: true }).fill("拖进来的照片");
  await page.getByRole("button", { name: "保存草稿", exact: true }).click();
  await expect(page.locator(".drawer-footer [role=status]")).toContainText("已保存");
  const moment = (await (await context.request.get("/api/admin/moments")).json()).items.find((item: { text: string }) => item.text === `粘贴图片的小记 ${suffix}`);
  expect(moment.images).toHaveLength(2);
  expect(moment.images[1].alt).toBe("拖进来的照片");
  await page.screenshot({ path: path.resolve(".test-data", "paste-images-moment.png") });

  // 6. Media library: drop onto the page to upload; a file dropped outside any drop zone never navigates away.
  await page.goto("/admin/media");
  await drop(page.locator(".media-drop-zone"), [second].map(file => ({ ...file, name: `媒体页拖入-${suffix}.png` })));
  await expect(page.locator(".media-library-grid")).toContainText(`媒体页拖入-${suffix}.png`, { timeout: 20000 });
  await page.goto("/admin/settings");
  await drop(page.locator("body"), [second]);
  await expect(page).toHaveURL(/\/admin\/settings$/);
  expect(faults).toEqual([]);
});

test("一次粘贴超过 9 张时，小记只收前 9 张并说明原因", async ({ page, context }) => {
  await session(context);
  const tiny = await sharp({ create: { width: 40, height: 40, channels: 3, background: { r: 10, g: 10, b: 10 } } }).png().toBuffer();
  const files = await Promise.all(Array.from({ length: 10 }, (_, index) => payload(`批量-${index}.png`, "image/png", Buffer.concat([tiny]))));
  await page.goto("/admin/moments");
  await page.route("**/api/admin/media", route => route.request().method() === "POST" ? route.abort("failed") : route.continue());
  // Pasting images on the page itself (not in a field) opens a new moment with them.
  await paste(page.locator("body"), files);
  await expect(page.getByRole("complementary", { name: "写一条小记" })).toBeVisible();
  await expect(page.locator(".moment-image-pending")).toHaveCount(9);
  await expect(page.locator(".moment-image-notice")).toContainText("已忽略多出的 1 张");
  await expect(page.locator(".drawer-footer [role=status]")).toContainText("有图片上传失败", { timeout: 20000 });
});


