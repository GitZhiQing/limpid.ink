/// <reference types="vitest/globals" />
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import sharp from "sharp";
import { scratch } from "./support/scratch";
import { openDatabase, applyMigrations, type DatabaseContext } from "../src/server/db";
import { initializeAdmin } from "../src/server/admin-account";
import { articleService } from "../src/server/articles";
import { mediaService, isMediaPublic } from "../src/server/media";
import { contentTransferService, parseMarkdownFile, rewriteImageDestinations } from "../src/server/content-transfer";
import { packArchive, unpackArchive } from "../src/server/portable-archive";
import { draftValues, type DraftInput } from "../src/lib/content";
import { mergeDrafts, diffLines } from "../src/lib/revision-diff";
import { publicSitemap, rssFeed } from "../src/server/public-output";
import { readConfig } from "../src/server/config";
import { momentService } from "../src/server/moments";
import { trustedClientIp, authenticatedProxyRequest } from "../src/server/proxy-ip";

let context: DatabaseContext, actor: string, root: string, image: Buffer;
const empty: DraftInput = { title: "标题", slug: "test", markdown: "", categoryId: null, tagIds: [], pinned: false, publishedAt: null };
beforeAll(async () => { root = scratch("workflow"); context = openDatabase(path.join(root, "blog.sqlite")); applyMigrations(context); actor = await initializeAdmin(context, { email: `owner-${randomUUID()}@example.test`, password: randomBytes(24).toString("base64url") }); image = await sharp({ create: { width: 600, height: 400, channels: 3, background: "#879780" } }).png().toBuffer(); });
afterAll(() => context.sqlite.close());
it("三方合并组合非重叠修改，保留尾部换行和删除语义", () => {
  const base = { ...empty, markdown: "A\nB\nC\n" };
  const local = { ...base, markdown: "A1\nB\nC\n" }, server = { ...base, markdown: "A\nB\nC1\n" };
  expect(mergeDrafts(base, local, server)).toMatchObject({ conflicts: 0, draft: { markdown: "A1\nB\nC1\n" } });
  expect(mergeDrafts(base, { ...base, markdown: "A\nC\n" }, server).draft.markdown).toBe("A\nC1\n");
  expect(mergeDrafts({ ...empty, markdown: "A" }, { ...empty, markdown: "" }, { ...empty, markdown: "A" }).draft.markdown).toBe("");
});
it("重叠修改、插入及属性冲突不静默覆盖，大文档有界比较", () => {
  const base = { ...empty, markdown: "A\nB" };
  const plan = mergeDrafts(base, { ...base, title: "本地", markdown: "A\n本地" }, { ...base, title: "服务器", markdown: "A\n服务器" });
  expect(plan.conflicts).toBe(2); expect(plan.parts.some(item => item.kind === "conflict")).toBe(true); expect(plan.fields[0].key).toBe("title");
  const large = "line\n".repeat(2000); expect(diffLines(large, "modified\n" + large).some(item => item.kind === "added")).toBe(true);
});
it("版本比较与合并保存使用真实历史，版本更新后仍返回409", () => {
  let post = articleService(context).createArticle(actor); post = articleService(context).saveDraft(post.id, { ...empty, slug: "merge-proof", markdown: "A\nB" }, post.version, actor); const baseId = post.draft.id;
  post = articleService(context).publish(post.id, baseId, post.version, actor);
  post = articleService(context).saveDraft(post.id, { ...draftValues(post.draft), markdown: "A\n服务器" }, post.version, actor);
  const plan = articleService(context).mergePreview(post.id, baseId, { ...draftValues(post.draft), markdown: "本地\nB" }, actor); expect(plan.plan.conflicts).toBe(0);
  const merged = articleService(context).mergeSave(post.id, baseId, plan.plan.draft, plan.current.version, actor);
  expect(merged.draft.markdown).toBe("本地\n服务器"); expect(merged.publishedRevisionId).toBe(baseId); expect(articleService(context).getPublicPost("merge-proof").post?.markdown).toBe("A\nB");
  expect(() => articleService(context).mergeSave(post.id, baseId, plan.plan.draft, plan.current.version, actor)).toThrow();
  expect(articleService(context).compare(post.id, baseId, merged.draft.id, actor).parts.some(item => item.kind === "added")).toBe(true);
  expect(() => articleService(context).compare(post.id, baseId, merged.draft.id, randomUUID())).toThrow();
});
it("Markdown 元信息是受控单行数据，不执行 YAML 或隐式发布", () => {
  const parsed = parseMarkdownFile(Buffer.from('---\ntitle: "导入"\nslug: "imported"\ntags: ["web"]\npinned: true\n---\n\n正文')); expect(parsed.markdown).toBe("正文"); expect(parsed.metadata.tags).toEqual(["web"]);
  for (const source of ['---\ntitle: !execute command\n---\n\n正文', '---\ntitle: first\ntitle: second\n---\n\n正文', '---\nscript: "bad"\n---\n\n正文']) expect(() => parseMarkdownFile(Buffer.from(source))).toThrow();
});
it("只改图片目的地，代码、描述、图注里的相同地址保持原样", () => {
  const source = '![caption /media/id](/media/id "图注 /media/id")\n\n```md\n![代码](/media/id)\n```\n\n[ref]: /media/id\n![引用][ref]';
  const changed = rewriteImageDestinations(source, () => "../media/new.png"); expect(changed).toContain('![caption /media/id](../media/new.png "图注 /media/id")'); expect(changed).toContain('![代码](/media/id)'); expect(changed).toContain('[ref]: ../media/new.png');
});
it("重写单图路径时保留百分比、对齐和图片说明", () => {
  const line = '::image{src="/media/id" align="right" width="63%" alt="图" caption="图注" source="https://example.test/"}';
  expect(rewriteImageDestinations(line, () => "../media/new.png")).toBe(line.replace("/media/id", "../media/new.png"));
});
it("受控 tar.gz 包校验、重复路径、链接和穿越均被拒绝", () => {
  const archive = packArchive(new Map([["posts/first.md", Buffer.from("first")]])); expect(unpackArchive(archive).get("posts/first.md")!.toString()).toBe("first");
  expect(() => packArchive(new Map([["../outside", Buffer.from("bad")]]))).toThrow();
  const raw = Buffer.alloc(1024); raw.write("../bad"); raw[156] = 50; expect(() => unpackArchive(gzipSync(raw))).toThrow(); expect(() => unpackArchive(Buffer.from("bad"))).toThrow();
});
it("导入先预检后确认，重复确认幂等；配图真实保存但不会公开", async () => {
  const files = new Map([["post.md", Buffer.from('---\ntitle: "图文导入"\nslug: "import-proof"\ncategory: "design"\ntags: ["web"]\n---\n\n![原图](photo.png "图注")')], ["photo.png", image]]);
  const service = contentTransferService(context), before = articleService(context).listAdminArticles().length;
  const plan = await service.prepare(files, actor); expect(articleService(context).listAdminArticles().length).toBe(before); expect(plan.media).toBe(1);
  const result = await service.commit(plan.id, plan.digest, actor); expect(result.published).toBe(false); expect(result.articleIds.length).toBe(1); expect((await service.commit(plan.id, plan.digest, actor)).repeated).toBe(true); expect(articleService(context).listAdminArticles().length).toBe(before + 1);
  const imported = articleService(context).getAdminArticle(result.articleIds[0]); expect(imported.draft.markdown).toContain(result.mediaIds[0]); expect(imported.status).toBe("draft"); expect(isMediaPublic(context, result.mediaIds[0])).toBe(false); expect((await mediaService(context).file(result.mediaIds[0])).data.equals(image)).toBe(true);
});
it("同名导入新增地址，原文未覆盖；缺图与伪图片失败不写文章", async () => {
  const service = contentTransferService(context); const plan = await service.prepare(new Map([["post.md", Buffer.from('---\nslug: "import-proof"\n---\n\n新的导入正文')]]), actor); expect(plan.articles[0].renamed).toBe(true); expect(plan.articles[0].slug).not.toBe("import-proof");
  await expect(service.prepare(new Map([["post.md", Buffer.from("![缺图](missing.png)")]]), actor)).rejects.toMatchObject({ code: "IMPORT_IMAGE_MISSING" });
  const invalid = await service.prepare(new Map([["bad.md", Buffer.from("![伪图片](bad.png)")], ["bad.png", Buffer.from("not-an-image")]]), actor); const before = articleService(context).listAdminArticles().length; await expect(service.commit(invalid.id, invalid.digest, actor)).rejects.toMatchObject({ status: 400 }); expect(articleService(context).listAdminArticles().length).toBe(before);
});
it("批量导出包含原图和哈希，不含账号或配置，可重新导入为新草稿", async () => {
  const service = contentTransferService(context); const exported = await service.exportContent("draft", [], actor), files = unpackArchive(exported.data); expect(files.has("manifest.json")).toBe(true); expect([...files.keys()].some(name => name.startsWith("media/"))).toBe(true); expect([...files.keys()].some(name => /account|config|sqlite|secret/.test(name))).toBe(false);
  const plan = await service.prepare(exported.data, actor); const result = await service.commit(plan.id, plan.digest, actor); expect(result.articleIds.length).toBe(exported.articles); expect(result.published).toBe(false);
  await expect(service.prepare(exported.data, randomUUID())).rejects.toMatchObject({ status: 403 });
});
it("RSS 和 sitemap 只读公开快照，撤回后条目与图片立即消失", async () => {
  const media = await mediaService(context).upload({ id: randomUUID(), name: "rss.png", type: "image/png", bytes: image }, actor);
  let post = articleService(context).createArticle(actor); post = articleService(context).saveDraft(post.id, { ...empty, title: "RSS & <标题>", slug: "rss-proof", markdown: `公开RSS正文\n\n![图](/media/${media.id})` }, post.version, actor); post = articleService(context).publish(post.id, post.draft.id, post.version, actor); post = articleService(context).saveDraft(post.id, { ...draftValues(post.draft), markdown: "私人RSS草稿不能出现" }, post.version, actor);
  const config = readConfig({ DATABASE_PATH: context.filename, AUTH_SECRET: "s".repeat(48), APP_URL: "https://limpid.example" });
  const rss = await rssFeed(context, config); expect(rss).toContain("公开RSS正文"); expect(rss).not.toContain("私人RSS草稿"); expect(rss).toContain("RSS &amp; &lt;标题&gt;"); expect(publicSitemap(context, config).some(item => item.url.endsWith("rss-proof"))).toBe(true);
  articleService(context).unpublish(post.id, post.version, actor); expect(await rssFeed(context, config)).not.toContain("公开RSS正文"); expect(publicSitemap(context, config).some(item => item.url.endsWith("rss-proof"))).toBe(false);
  momentService(context).create({ id: randomUUID(), text: "公开RSS小记" }, actor); momentService(context).create({ id: randomUUID(), text: "私人RSS小记", visibility: "private" }, actor); const noteRss = await rssFeed(context, config); expect(noteRss).toContain("公开RSS小记"); expect(noteRss).not.toContain("私人RSS小记");
});
it("可信代理地址需独立密钥，转发头不能伪造限流来源", () => {
  const config = readConfig({ DATABASE_PATH: context.filename, AUTH_SECRET: "s".repeat(48), APP_URL: "https://limpid.example", TRUST_PROXY: "1", PROXY_SECRET: "p".repeat(48) });
  const spoof = new Headers({ "X-Forwarded-For": "1.2.3.4", "X-Limpid-Client-IP": "1.2.3.4" }); expect(trustedClientIp(spoof, config)).toBe(null);
  spoof.set("X-Limpid-Proxy-Key", config.proxySecret!); expect(trustedClientIp(spoof, config)).toBe("1.2.3.4");
  const sanitized = authenticatedProxyRequest(new Request(config.origin, { headers: spoof }), config); expect(sanitized.headers.has("X-Forwarded-For")).toBe(false); expect(sanitized.headers.has("X-Limpid-Proxy-Key")).toBe(false); expect(sanitized.headers.get("X-Limpid-Client-IP")).toBe("1.2.3.4");
  spoof.set("X-Limpid-Client-IP", "1.2.3.4, 5.6.7.8"); expect(trustedClientIp(spoof, config)).toBe(null);
});
it("小记永久地址与订阅只读取公开小记和有序配图，设为仅自己可见后不可读", async () => {
  const media = await mediaService(context).upload({ id: randomUUID(), name: "moment-permalink.png", type: "image/png", bytes: image }, actor);
  const note = momentService(context).create({ id: randomUUID(), text: "永久链接公开文字", images: [{ mediaId: media.id, alt: "原描述", caption: "原图注", source: "" }] }, actor);
  expect(momentService(context).getPublic(note.id).text).toBe("永久链接公开文字"); expect(momentService(context).getPublic(note.id).images[0].caption).toBe("原图注");
  const config = readConfig({ DATABASE_PATH: context.filename, AUTH_SECRET: "s".repeat(48), APP_URL: "https://limpid.example" });
  expect(await rssFeed(context, config)).toContain(`/moments/${note.id}`); expect(publicSitemap(context, config).some(item => item.url.endsWith(note.id))).toBe(true);
  mediaService(context).quarantine(media.id, media.version, actor); expect(momentService(context).getPublic(note.id).text).toBe("永久链接公开文字"); expect(momentService(context).getPublic(note.id).images[0].widths).toEqual([]);
  momentService(context).update(note.id, { expectedVersion: momentService(context).get(note.id).version, visibility: "private" }, actor); expect(() => momentService(context).getPublic(note.id)).toThrow(); expect(await rssFeed(context, config)).not.toContain(`/moments/${note.id}`);
});
it("自托管字体哈希、许可、unicode-range 与字体来源均可核对", () => {
  const fonts = path.resolve("public/fonts"); const manifest = JSON.parse(readFileSync(path.join(fonts, "manifest.json"), "utf8")) as { path: string; bytes: number; sha256: string }[]; expect(manifest.length).toBeGreaterThan(3);
  for (const file of manifest) { const bytes = readFileSync(path.resolve("public", file.path.slice(1))); expect(bytes.toString("ascii", 0, 4)).toBe("wOF2"); expect(createHash("sha256").update(bytes).digest("hex")).toBe(file.sha256); }
  const css = readFileSync(path.join(fonts, "fonts.css"), "utf8"); expect(css).toContain("unicode-range"); expect(css).toContain("font-display: swap"); expect(css).not.toMatch(/https?:\/\//);
  for (const type of ["latin-sans", "latin-mono", "sans", "mono"]) expect(readFileSync(path.join(fonts, `${type}-OFL.txt`), "utf8")).toContain("SIL OPEN FONT LICENSE Version 1.1");
});
