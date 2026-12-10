/// <reference types="vitest/globals" />
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { openDatabase, applyMigrations, type DatabaseContext } from "../src/server/db";
import { initializeAdmin } from "../src/server/admin-account";
import { mediaService, isMediaPublic, assertMediaReady, uploadsRoot, safeMediaPath } from "../src/server/media";
import { articleService } from "../src/server/articles";
import { renderMarkdown, validateMarkdown } from "../src/server/markdown";
import { momentService } from "../src/server/moments";
import { readSettings, saveSettings } from "../src/server/settings";
import { draftValues } from "../src/lib/content";
import { imagesMarkdown, imageDirective, MAX_UPLOAD_BYTES, type MediaUse, type MediaInfo } from "../src/lib/media";

let context: DatabaseContext, actor: string, original: Buffer, portrait: Buffer;
let first: MediaInfo, second: MediaInfo;
const root = path.resolve(".test-data");
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
beforeAll(async () => {
  if (!existsSync(root)) mkdirSync(root);
  context = openDatabase(path.join(mkdtempSync(path.join(root, "media-")), "blog.sqlite")); applyMigrations(context);
  actor = await initializeAdmin(context, { email: `owner-${randomUUID()}@example.test`, password: randomBytes(24).toString("base64url") });
  original = await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 92, g: 132, b: 98 } } }).png().toBuffer();
  portrait = await sharp({ create: { width: 600, height: 1000, channels: 3, background: { r: 142, g: 92, b: 81 } } }).jpeg().toBuffer();
});
afterAll(() => context.sqlite.close());

function use(info: MediaInfo, caption = "每次使用的图注"): MediaUse { return { mediaId: info.id, alt: "图片中文描述", caption, source: "" }; }

describe("真实图片上传与文件保存", () => {
  it("生成真实图文件，原图字节不变，派生图可解码", async () => {
    first = await mediaService(context).upload({ id: randomUUID(), name: "横图.png", type: "image/png", bytes: original }, actor);
    second = await mediaService(context).upload({ id: randomUUID(), name: "竖图.jpg", type: "image/jpeg", bytes: portrait }, actor);
    expect(first.state).toBe("ready"); expect(first.width).toBe(1200); expect(second.height).toBe(1000);
    const file = await mediaService(context).file(first.id);
    expect(digest(file.data)).toBe(digest(original));
    const thumbnail = await mediaService(context).file(first.id, "thumb");
    const metadata = await sharp(thumbnail.data).metadata();
    expect(metadata.width).toBe(320); expect(metadata.height).toBe(320);
    expect(first.storedBytes).toBeGreaterThan(first.bytes);
    expect(isMediaPublic(context, first.id)).toBe(false);
  });
  it("真实WebP和带旋转信息JPEG可处理，原图不被旋转派生覆盖", async () => {
    const webp = await sharp(original).webp().toBuffer();
    const uploaded = await mediaService(context).upload({ id: randomUUID(), name: "真实.webp", type: "image/webp", bytes: webp }, actor);
    expect(uploaded.mime).toBe("image/webp");
    const rotated = await sharp(portrait).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const entry = await mediaService(context).upload({ id: randomUUID(), name: "旋转.jpg", type: "image/jpeg", bytes: rotated }, actor);
    expect(entry.width).toBe(1000); expect(entry.height).toBe(600);
    expect(digest((await mediaService(context).file(entry.id)).data)).toBe(digest(rotated));
  });
  it("上传重试使用同一ID不会增加文件或重复数据库记录", async () => {
    const before = mediaService(context).list().total;
    const retried = await mediaService(context).upload({ id: first.id, name: "横图.png", type: "image/png", bytes: original }, actor);
    expect(retried.id).toBe(first.id); expect(mediaService(context).list().total).toBe(before);
    await expect(mediaService(context).upload({ id: first.id, name: "另一张.jpg", type: "image/jpeg", bytes: portrait }, actor)).rejects.toMatchObject({ status: 409 });
  });
  it("拒绝伪装MIME、SVG、空文件、路径穿越和大于10MiB", async () => {
    const upload = (name: string, type: string, bytes: Buffer) => mediaService(context).upload({ id: randomUUID(), name, type, bytes }, actor);
    const count = mediaService(context).list().total;
    await expect(upload("恶意.jpg", "image/jpeg", Buffer.from("<svg><script>alert(1)</script></svg>"))).rejects.toMatchObject({ status: 400 });
    await expect(upload("不一致.jpg", "image/jpeg", original)).rejects.toMatchObject({ status: 400 });
    await expect(upload("../../outside.png", "image/png", original)).rejects.toMatchObject({ status: 400 });
    await expect(upload("大图.png", "image/png", Buffer.alloc(MAX_UPLOAD_BYTES + 1))).rejects.toMatchObject({ status: 413 });
    await expect(upload("空.png", "image/png", Buffer.alloc(0))).rejects.toMatchObject({ status: 413 });
    expect(mediaService(context).list().total).toBe(count);
    expect(() => safeMediaPath(context, "../outside")).toThrow();
  });
  it("总磁盘额度包含原图和派生图，超限不写入假媒体记录", async () => {
    const count = mediaService(context).list().total;
    await expect(mediaService(context, first.bytes).upload({ id: randomUUID(), name: "额度测试.png", type: "image/png", bytes: original }, actor)).rejects.toMatchObject({ code: "MEDIA_QUOTA_EXCEEDED" });
    expect(mediaService(context).list().total).toBe(count);
  });
  it("真实磁盘故障记为失败，不把未完成上传标为ready", async () => {
    const disk = openDatabase(path.join(mkdtempSync(path.join(root, "broken-storage-")), "blog.sqlite"));
    try {
      applyMigrations(disk);
      const owner = await initializeAdmin(disk, { email: `owner-${randomUUID()}@example.test`, password: randomBytes(24).toString("base64url") });
      writeFileSync(uploadsRoot(disk), "not-a-directory");
      await expect(mediaService(disk).upload({ id: randomUUID(), name: "disk.png", type: "image/png", bytes: original }, owner)).rejects.toMatchObject({ status: 503 });
      expect(mediaService(disk).list().items[0].state).toBe("failed");
      expect(() => assertMediaReady(disk, [mediaService(disk).list().items[0].id])).toThrow();
    } finally { disk.sqlite.close(); }
  });
});

describe("Markdown图像排版与公开权限", () => {
  it("普通、竖图、截图、宽图与图组使用白名单，保持尺寸比例", async () => {
    const source = [imagesMarkdown([use(first)]), imageDirective(use(second), "portrait"), imageDirective(use(first), "screenshot"), imageDirective(use(first), "wide"), imagesMarkdown([use(first), use(second)], "gallery", 2)].join("\n\n");
    const result = await renderMarkdown(source, context);
    expect(result.html).toContain("figure portrait"); expect(result.html).toContain("figure screenshot"); expect(result.html).toContain("figure wide"); expect(result.html).toContain("image-grid two");
    expect(result.html).toContain('width="1200"'); expect(result.html).toContain('height="800"'); expect(result.html).toContain("srcset="); expect(result.html).toContain("data-full-src=");
    expect(result.html).toContain("每次使用的图注");
    expect(result.html).not.toContain("图片中文描述 layout");
  });
  it("标准Markdown引用式图片也进入尺寸派生和发布引用索引", async () => {
    const source = `![引用式图片][photo]\n\n[photo]: /media/${first.id} "引用图注"`;
    const html = (await renderMarkdown(source, context)).html;
    expect(html).toContain('width="1200"'); expect(html).toContain("srcset="); expect(html).toContain("引用图注");
    const service = articleService(context);
    let post = service.createArticle(actor);
    post = service.saveDraft(post.id, { ...draftValues(post.draft), title: "引用式图片", markdown: source }, post.version, actor);
    expect(mediaService(context).get(first.id).references.some(item => item.id === post.id)).toBe(true);
  });
  it("图片指令不执行未知属性、脚本协议或嵌套正文", () => {
    for (const input of [
      '::image{src="javascript:alert(1)"}',
      `::image{src="/media/${first.id}" onerror="alert(1)"}`,
      `::image{src="/media/${first.id}" style="position:fixed"}`,
      `:::gallery{columns="9"}\n${imageDirective(use(first))}\n${imageDirective(use(second))}\n:::`,
      `:::gallery\nhello\n:::`
    ]) expect(() => validateMarkdown(input)).toThrow();
  });
  it("只有发布快照的引用使媒体公开；草稿改图不影响公开版，撤回后私有", () => {
    const service = articleService(context);
    let post = service.createArticle(actor);
    post = service.saveDraft(post.id, { ...draftValues(post.draft), title: "图片真实发布", markdown: imagesMarkdown([use(first)]) }, post.version, actor);
    expect(isMediaPublic(context, first.id)).toBe(false);
    const oldRevision = post.draft.id;
    post = service.publish(post.id, post.draft.id, post.version, actor);
    expect(isMediaPublic(context, first.id)).toBe(true);
    post = service.saveDraft(post.id, { ...draftValues(post.draft), markdown: imagesMarkdown([use(second)]) }, post.version, actor);
    expect(isMediaPublic(context, second.id)).toBe(false); expect(isMediaPublic(context, first.id)).toBe(true);
    post = service.unpublish(post.id, post.version, actor);
    expect(isMediaPublic(context, first.id)).toBe(false);
    expect(() => mediaService(context).recycle(first.id, first.version, actor)).toThrow("历史版本");
    const restored = service.restore(post.id, oldRevision, post.version, actor);
    expect(restored.draft.markdown).toContain(first.id);
    expect(isMediaPublic(context, first.id)).toBe(false);
  });
  it("媒体默认描述修改不回写已保存Markdown和小记说明", () => {
    const service = momentService(context);
    let moment = service.create(randomUUID(), "图片小记", actor, [use(second, "首次使用的图注")]);
    moment = service.publish(moment.id, moment.version, actor);
    expect(isMediaPublic(context, second.id)).toBe(true);
    const info = mediaService(context).get(second.id).item;
    mediaService(context).update(second.id, info.version, { alt: "默认描述更改", caption: "默认图注更改", source: "" }, actor);
    expect(service.listPublic().items.find(item => item.id === moment.id)?.images[0].caption).toBe("首次使用的图注");
    moment = service.save(moment.id, "图片顺序的草稿", moment.version, actor, [use(first), use(second)]);
    expect(service.listPublic().items.find(item => item.id === moment.id)?.images.length).toBe(1);
    service.unpublish(moment.id, moment.version, actor);
    expect(isMediaPublic(context, second.id)).toBe(false);
  });
  it("关于图片引用同步公开，移除后仍只保留实际有效权限", () => {
    const before = readSettings(context);
    const current = saveSettings({ ...before.values, aboutMarkdown: imagesMarkdown([use(first)]) }, before.version, actor, context);
    expect(isMediaPublic(context, first.id)).toBe(true);
    saveSettings({ ...current.values, aboutMarkdown: "已移除配图" }, current.version, actor, context);
    expect(isMediaPublic(context, first.id)).toBe(false);
  });
  it("没有引用的图片可回收恢复但原图不删除", async () => {
    let unused = await mediaService(context).upload({ id: randomUUID(), name: "未使用.png", type: "image/png", bytes: original }, actor);
    const source = path.join(uploadsRoot(context), unused.id, "original.png");
    mediaService(context).recycle(unused.id, unused.version, actor);
    expect(existsSync(source)).toBe(true);
    await expect(mediaService(context).file(unused.id)).rejects.toMatchObject({ status: 404 });
    unused = mediaService(context).get(unused.id).item;
    expect(mediaService(context).restore(unused.id, unused.version, actor).state).toBe("ready");
    expect(digest((await mediaService(context).file(unused.id)).data)).toBe(digest(original));
  });
  it("发布前检查实际文件，缺失派生图不能报成功", () => {
    const originalPath = path.join(uploadsRoot(context), first.id, "thumb.webp");
    const parked = path.join(uploadsRoot(context), first.id, "thumb-parked.webp");
    renameSync(originalPath, parked);
    try { expect(() => assertMediaReady(context, [first.id])).toThrow("图片文件缺失"); }
    finally { renameSync(parked, originalPath); }
  });
  it("重新打开SQLite后原图、尺寸和引用仍可读", async () => {
    const filename = context.filename; context.sqlite.close(); context = openDatabase(filename);
    expect(mediaService(context).get(first.id).references.length).toBeGreaterThan(0);
    expect(digest((await mediaService(context).file(first.id)).data)).toBe(digest(original));
  });
});
