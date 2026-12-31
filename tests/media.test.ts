/// <reference types="vitest/globals" />
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { existsSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { scratch } from "./support/scratch";
import { openDatabase, applyMigrations, type DatabaseContext } from "../src/server/db";
import { initializeAdmin } from "../src/server/admin-account";
import { mediaService, isMediaPublic, assertMediaReady, uploadsRoot, safeMediaPath } from "../src/server/media";
import { articleService } from "../src/server/articles";
import { renderMarkdown, validateMarkdown } from "../src/server/markdown";
import { momentService } from "../src/server/moments";
import { readSettings, saveSettings, readAbout, saveAboutDraft, publishAbout } from "../src/server/settings";
import { draftValues } from "../src/lib/content";
import { imagesMarkdown, imageDirective, MAX_UPLOAD_BYTES, type MediaUse, type MediaInfo } from "../src/lib/media";

let context: DatabaseContext, actor: string, original: Buffer, portrait: Buffer;
let first: MediaInfo, second: MediaInfo;
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
beforeAll(async () => {
  context = openDatabase(path.join(scratch("media"), "blog.sqlite")); applyMigrations(context);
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
    const disk = openDatabase(path.join(scratch("broken-storage"), "blog.sqlite"));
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

describe("粘贴的图片统一存为 WebP", () => {
  const pixels = async (bytes: Buffer) => (await sharp(bytes).ensureAlpha().raw().toBuffer()).toString("base64");
  const paste = (name: string, type: string, bytes: Buffer, id: string = randomUUID()) => mediaService(context).upload({ id, name, type, bytes, source: "paste" }, actor);
  // A screenshot: flat areas, sharp coloured text-like strokes, a transparent corner.
  async function screenshot() {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="700"><rect width="1200" height="700" fill="#f6f8fa"/><rect width="220" height="700" fill="#24292f"/><rect x="0" y="0" width="60" height="60" fill="none"/>${Array.from({ length: 24 }, (_, row) => `<text x="250" y="${40 + row * 26}" font-size="16" font-family="monospace" fill="${["#cf222e", "#0550ae", "#116329", "#8250df"][row % 4]}">const value${row} = renderMarkdown(source, context);</text>`).join("")}</svg>`;
    return sharp(Buffer.from(svg)).png().toBuffer();
  }
  // A photograph: smooth gradients with fine grain, which lossless coding cannot squeeze.
  async function photograph(width = 900, height = 600) {
    const raw = Buffer.alloc(width * height * 3); let seed = 42;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3; seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; const grain = (seed % 23) - 11;
      raw[i] = 90 + Math.sin(x / 40) * 50 + grain; raw[i + 1] = 120 + Math.cos(y / 35) * 50 + grain; raw[i + 2] = 110 + Math.sin((x + y) / 60) * 40 + grain;
    }
    return sharp(raw, { raw: { width, height, channels: 3 } });
  }
  it("截图转为无损 WebP：像素逐一相同、体积更小、文件名改为 .webp", async () => {
    const png = await screenshot();
    const item = await paste("粘贴图片-20261211-030000.png", "image/png", png);
    expect(item.mime).toBe("image/webp"); expect(item.originalName).toBe("粘贴图片-20261211-030000.webp");
    expect(item.width).toBe(1200); expect(item.height).toBe(700); expect(item.bytes).toBeLessThan(png.length);
    const stored = (await mediaService(context).file(item.id)).data;
    expect((await sharp(stored).metadata()).format).toBe("webp");
    expect(await pixels(stored)).toBe(await pixels(png));
  });
  it("照片类 PNG 转为高质量有损 WebP，远小于原图", async () => {
    const png = await (await photograph()).png().toBuffer();
    const item = await paste("复制的照片.png", "image/png", png);
    expect(item.mime).toBe("image/webp");
    expect(item.bytes).toBeLessThan(png.length / 3);
    const lossless = await sharp(png).webp({ lossless: true }).toBuffer();
    expect(item.bytes * 2.5).toBeLessThan(lossless.length);
  });
  it("粘贴的 JPEG 转为不大于原文件的 WebP，并按拍摄方向摆正", async () => {
    const jpeg = await (await photograph(600, 400)).withMetadata({ orientation: 6 }).jpeg({ quality: 80 }).toBuffer();
    const item = await paste("手机照片.jpg", "image/jpeg", jpeg);
    expect(item.mime).toBe("image/webp"); expect(item.bytes).toBeLessThanOrEqual(jpeg.length);
    expect(item.width).toBe(400); expect(item.height).toBe(600);
    const metadata = await sharp((await mediaService(context).file(item.id)).data).metadata();
    expect(metadata.width).toBe(400); expect(metadata.orientation ?? 1).toBe(1);
  });
  it("保留颜色配置；粘贴的 WebP 原样保存；非粘贴上传保持原格式", async () => {
    const wide = await sharp(await screenshot()).withIccProfile("p3").png().toBuffer();
    const profiled = await paste("广色域截图.png", "image/png", wide);
    expect((await sharp((await mediaService(context).file(profiled.id)).data).metadata()).hasProfile).toBe(true);
    const webp = await sharp(original).webp({ quality: 70 }).toBuffer();
    const kept = await paste("已是webp.webp", "image/webp", webp);
    expect(digest((await mediaService(context).file(kept.id)).data)).toBe(digest(webp));
    const file = await mediaService(context).upload({ id: randomUUID(), name: "选择的文件.png", type: "image/png", bytes: original, source: "file" }, actor);
    expect(file.mime).toBe("image/png");
  });
  it("粘贴上传重试时转码结果一致，被识别为同一张图片", async () => {
    const png = await screenshot(), id = randomUUID();
    const first = await paste("重试.png", "image/png", png, id);
    const count = mediaService(context).list().total;
    const again = await paste("重试.png", "image/png", png, id);
    expect(again.id).toBe(first.id); expect(mediaService(context).list().total).toBe(count);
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
    const four = await renderMarkdown(imagesMarkdown([use(first), use(second), use(first), use(second)], "gallery", 2), context);
    expect(four.html).toContain("image-grid four");
  });
  it("同一图片可分别设置对齐与宽度，预览和公开页保留原图尺寸、来源与图注", async () => {
    const source = [
      `::image{src="/media/${first.id}" align="right" width="63%" caption="图注" source="https://example.test/author"}`,
      `::image{src="/media/${first.id}" align="left" width="100%"}`,
      `::image{src="/media/${first.id}" width="1%"}`,
      '::image{src="https://example.test/remote.png" width="45%" alt="远程"}'
    ].join("\n\n");
    const { html } = await renderMarkdown(source, context);
    expect(html).toContain('class="figure align-right" style="width:63%"');
    expect(html).toContain('class="figure align-left" style="width:100%"');
    expect(html).toContain('class="figure align-center" style="width:1%"');
    expect(html).toContain('class="figure align-center" style="width:45%"');
    expect(html).toContain('width="1200" height="800"');
    expect(html).toContain(`data-full-src="/media/${first.id}"`);
    expect(html).toContain('<figcaption>图注 · <a href="https://example.test/author">来源</a></figcaption>');
    const preview = await renderMarkdown(source, context, { lines: true });
    expect(preview.html.replace(/ data-line="\d+"/g, "")).toBe(html);
  });
  it("只接受整数百分比和三种对齐，不接受自定义样式、冲突的旧版排版或图组内单图尺寸", () => {
    for (const attr of ['width="0%"', 'width="-1"', 'width="101%"', 'width="22.5%"', 'width="48px"', 'width="50%;color:red"', 'align="top"', 'layout="wide" width="40%"']) {
      expect(() => validateMarkdown(`::image{src="/media/${first.id}" ${attr}}`), attr).toThrow("图片指令");
    }
    expect(() => validateMarkdown(`:::gallery\n::image{src="/media/${first.id}" width="75%"}\n\n${imageDirective(use(second))}\n:::`)).toThrow("图组使用统一列宽");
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
    let moment = service.create({ id: randomUUID(), text: "图片小记", images: [use(second, "首次使用的图注")] }, actor);
    expect(isMediaPublic(context, second.id)).toBe(true);
    const info = mediaService(context).get(second.id).item;
    mediaService(context).update(second.id, info.version, { alt: "默认描述更改", caption: "默认图注更改", source: "" }, actor);
    expect(service.listPublic().items.find(item => item.id === moment.id)?.images[0].caption).toBe("首次使用的图注");
    moment = service.update(moment.id, { expectedVersion: moment.version, images: [use(first), use(second)] }, actor);
    expect(service.listPublic().items.find(item => item.id === moment.id)?.images.length).toBe(2);
    service.update(moment.id, { expectedVersion: moment.version, visibility: "private" }, actor);
    expect(isMediaPublic(context, second.id)).toBe(false);
  });
  it("关于图片引用同步公开，移除后仍只保留实际有效权限", () => {
    const before = readSettings(context);
    const current = saveSettings({ ...before.values, aboutMarkdown: imagesMarkdown([use(first)]) }, before.version, actor, context);
    expect(isMediaPublic(context, first.id)).toBe(true);
    saveSettings({ ...current.values, aboutMarkdown: "已移除配图" }, current.version, actor, context);
    expect(isMediaPublic(context, first.id)).toBe(false);
  });
  it("关于草稿中的配图不会公开或被误回收，发布后随公开版切换", async () => {
    const library = mediaService(context);
    const image = await library.upload({ id: randomUUID(), name: "about-only.png", type: "image/png", bytes: original }, actor);
    const before = readAbout(context);
    const saved = saveAboutDraft(imagesMarkdown([use(image)]), before.version, actor, context);
    expect(isMediaPublic(context, image.id)).toBe(false);
    expect(library.get(image.id).references).toMatchObject([{ kind: "about", scope: "草稿" }]);
    expect(library.list(1, "unused", "about-only").total).toBe(0);
    expect(() => library.recycle(image.id, image.version, actor)).toThrow("引用");
    const published = publishAbout(saved.version, actor, context);
    expect(isMediaPublic(context, image.id)).toBe(true);
    const next = saveAboutDraft(before.markdown, published.version, actor, context);
    expect(isMediaPublic(context, image.id)).toBe(true);
    publishAbout(next.version, actor, context);
    expect(isMediaPublic(context, image.id)).toBe(false);
    expect(library.list(1, "unused", "about-only").total).toBe(1);
  });
  it("没有引用的图片可回收恢复但原图不删除", async () => {
    let unused = await mediaService(context).upload({ id: randomUUID(), name: "未使用.png", type: "image/png", bytes: original }, actor);
    const source = path.join(uploadsRoot(context), unused.id, "original.png");
    // The "未被使用" view lists exactly what recycling would accept; the counts cover every view.
    const views = mediaService(context).list(1, "unused");
    expect(views.items.map(item => item.id)).toContain(unused.id);
    expect(views.items.every(item => item.references === 0)).toBe(true);
    expect(mediaService(context).list(1, "unused").items.some(item => item.id === first.id)).toBe(false);
    expect(views.counts.all).toBe(mediaService(context).list(1, "all").total);
    const recycledBefore = views.counts.recycled;
    const thumb = await mediaService(context).file(unused.id, "thumb");
    mediaService(context).recycle(unused.id, unused.version, actor);
    const after = mediaService(context).list(1, "recycled");
    expect(after.counts.recycled).toBe(recycledBefore + 1); expect(after.items.map(item => item.id)).toContain(unused.id);
    expect(mediaService(context).list(1, "unused").items.some(item => item.id === unused.id)).toBe(false);
    expect(existsSync(source)).toBe(true);
    await expect(mediaService(context).file(unused.id)).rejects.toMatchObject({ status: 404 });
    await expect(mediaService(context).file(unused.id, "thumb")).rejects.toMatchObject({ status: 404 });
    await expect(mediaService(context).file(unused.id, "thumb", randomUUID())).rejects.toMatchObject({ status: 403 });
    await expect(mediaService(context).file(unused.id, "original", actor)).rejects.toMatchObject({ status: 404 });
    await expect(mediaService(context).file(unused.id, "w480", actor)).rejects.toMatchObject({ status: 404 });
    expect((await mediaService(context).file(unused.id, "thumb", actor)).data.equals(thumb.data)).toBe(true);
    expect(isMediaPublic(context, unused.id)).toBe(false);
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
