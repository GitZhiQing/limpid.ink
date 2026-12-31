/// <reference types="vitest/globals" />
import { randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { scratch } from "./support/scratch";
import { openDatabase, applyMigrations, type DatabaseContext } from "../src/server/db";
import { initializeAdmin } from "../src/server/admin-account";
import { momentMarkdown, momentService, parseMomentCursor } from "../src/server/moments";
import { mediaService, isMediaPublic, mediaReferences } from "../src/server/media";
import { undoService } from "../src/server/undo";
import { adminOverview, listTrash } from "../src/server/overview";
import { searchAdmin } from "../src/server/search";
import { publicSitemap, rssFeed } from "../src/server/public-output";
import { readConfig } from "../src/server/config";
import { moments } from "../src/server/db/schema";
import type { MediaInfo, MediaUse } from "../src/lib/media";

let context: DatabaseContext;
let owner: string;
let image: MediaInfo;
let other: MediaInfo;
const service = () => momentService(context);
const undo = (token: { id: string } | undefined) => undoService(context).apply(token!.id, owner);
const use = (info: MediaInfo, caption = ""): MediaUse => ({ mediaId: info.id, alt: "描述", caption, source: "" });
const config = () => readConfig({ APP_URL: "http://127.0.0.1:3000", DATABASE_PATH: context.filename, AUTH_SECRET: randomBytes(48).toString("base64url") });
const post = (text: string, extra: { images?: MediaUse[]; visibility?: "public" | "private" } = {}) => service().create({ id: randomUUID(), text, ...extra }, owner);

beforeEach(async () => {
  context = openDatabase(path.join(scratch("moments"), "blog.sqlite")); applyMigrations(context);
  owner = await initializeAdmin(context, { email: `owner-${randomBytes(6).toString("hex")}@example.test`, password: randomBytes(24).toString("base64url") });
  const png = await sharp({ create: { width: 400, height: 300, channels: 3, background: { r: 92, g: 132, b: 98 } } }).png().toBuffer();
  image = await mediaService(context).upload({ id: randomUUID(), name: "a.png", type: "image/png", bytes: png }, owner);
  other = await mediaService(context).upload({ id: randomUUID(), name: "b.png", type: "image/png", bytes: png }, owner);
});
afterEach(() => context.sqlite.close());

describe("发出、修改、可见性、回收站", () => {
  it("发出立即公开；同一请求重复只算一次；空的不能发出；超限明确拒绝", () => {
    const id = randomUUID();
    const first = service().create({ id, text: "此刻在想什么", images: [use(image)] }, owner);
    expect(first).toMatchObject({ text: "此刻在想什么", visibility: "public", deletedAt: null, version: 1 });
    expect(first.undo).toBeTruthy();
    const again = service().create({ id, text: "此刻在想什么", images: [use(image)] }, owner);
    expect(again.undo).toBeUndefined();
    expect(service().listPublic().items.map(item => item.id)).toEqual([id]);
    expect(isMediaPublic(context, image.id)).toBe(true);
    expect(() => post("  ")).toThrow("写点文字");
    expect(() => post("x".repeat(5001))).toThrow();
    expect(() => service().create({ id: randomUUID(), text: "九张以上", images: Array.from({ length: 10 }, () => use(image)) }, owner)).toThrow();
    expect(() => service().create({ id, text: "同一个 id 换了内容" }, owner)).toThrow("已经发出过");
  });
  it("仅自己可见的不进前台、RSS、站点地图，图片也不公开；切换可见性立即生效", async () => {
    const hidden = post("只给自己看", { images: [use(other)], visibility: "private" });
    expect(service().listPublic().items).toEqual([]);
    expect(() => service().getPublic(hidden.id)).toThrow();
    expect(isMediaPublic(context, other.id)).toBe(false);
    expect(mediaReferences(context, other.id)[0]).toMatchObject({ kind: "moment", scope: "仅自己可见" });
    expect(await rssFeed(context, config())).not.toContain("只给自己看");
    expect(publicSitemap(context, config()).some(item => item.url.endsWith(hidden.id))).toBe(false);
    const shown = service().update(hidden.id, { expectedVersion: hidden.version, visibility: "public" }, owner);
    expect(service().getPublic(hidden.id).text).toBe("只给自己看");
    expect(isMediaPublic(context, other.id)).toBe(true);
    expect(await rssFeed(context, config())).toContain("只给自己看");
    expect(publicSitemap(context, config()).some(item => item.url.endsWith(hidden.id))).toBe(true);
    undo(shown.undo);
    expect(service().get(hidden.id).visibility).toBe("private");
  });
  it("修改文字、图片和时间；过期版本 409，不覆盖；没改什么就不加版本", () => {
    const item = post("第一版", { images: [use(image)] });
    const edited = service().update(item.id, { expectedVersion: item.version, text: "第二版", images: [use(other, "新图注"), use(image)] }, owner);
    expect(edited).toMatchObject({ text: "第二版", version: 2 });
    expect(edited.images.map(entry => entry.mediaId)).toEqual([other.id, image.id]);
    expect(service().getPublic(item.id).images[0].caption).toBe("新图注");
    expect(() => service().update(item.id, { expectedVersion: item.version, text: "过期的编辑" }, owner)).toThrow("另一个窗口");
    expect(service().get(item.id).text).toBe("第二版");
    expect(service().update(item.id, { expectedVersion: 2, text: "第二版" }, owner)).toMatchObject({ version: 2 });
    const earlier = new Date(Date.now() - 86400000).toISOString();
    const moved = service().update(item.id, { expectedVersion: 2, postedAt: earlier }, owner);
    expect(moved.postedAt).toBe(earlier);
    expect(service().getPublic(item.id).publishedAt).toBe(earlier);
    expect(() => service().update(item.id, { expectedVersion: 3, postedAt: new Date(Date.now() + 86400000).toISOString() }, owner)).toThrow("晚于现在");
    expect(() => service().update(item.id, { expectedVersion: 3, text: "", images: [] }, owner)).toThrow("写点文字");
  });
  it("删除进回收站：前台消失、侧栏和回收站计数、仍引用的图片不能回收；恢复回到原位", () => {
    const keep = post("留着的");
    const item = post("要删除的", { images: [use(image)] });
    const removed = service().remove(item.id, item.version, owner);
    expect(removed.deletedAt).not.toBeNull();
    expect(service().listPublic().items.map(entry => entry.id)).toEqual([keep.id]);
    expect(service().listAdmin().items.map(entry => entry.id)).toEqual([keep.id]);
    expect(() => service().getPublic(item.id)).toThrow();
    expect(() => service().update(item.id, { expectedVersion: removed.version, text: "改不了" }, owner)).toThrow("回收站");
    expect(isMediaPublic(context, image.id)).toBe(false);
    expect(mediaReferences(context, image.id)[0].scope).toBe("回收站中的小记");
    expect(() => mediaService(context).recycle(image.id, image.version, owner)).toThrow("小记");
    expect(adminOverview(owner, context)).toMatchObject({ moments: 1, trash: 1 });
    expect(listTrash(owner, context)).toEqual([expect.objectContaining({ kind: "moment", id: item.id, title: "要删除的" })]);
    expect(searchAdmin("要删除", owner, context).moments).toEqual([]);
    const back = service().restore(item.id, removed.version, owner);
    expect(back.deletedAt).toBeNull();
    expect(service().listPublic().items.map(entry => entry.id)).toEqual([item.id, keep.id]);
    expect(searchAdmin("要删除", owner, context).moments.map(hit => hit.href)).toEqual([`/admin/moments?item=${item.id}`]);
  });
});

describe("撤销", () => {
  it("撤销发出：移到回收站，文字留着", () => {
    const item = post("发错了");
    undo(item.undo);
    expect(service().get(item.id)).toMatchObject({ text: "发错了" });
    expect(service().get(item.id).deletedAt).not.toBeNull();
    expect(service().listPublic().items).toEqual([]);
  });
  it("撤销修改只放回改过的字段；之后又改过同一字段就拒绝", () => {
    const item = post("原文", { images: [use(image)] });
    const changed = service().update(item.id, { expectedVersion: item.version, text: "改后", images: [use(other)] }, owner);
    // A later change to another field (visibility) does not block undoing the text and images.
    const hidden = service().update(item.id, { expectedVersion: changed.version, visibility: "private" }, owner);
    undo(changed.undo);
    expect(service().get(item.id)).toMatchObject({ text: "原文", visibility: "private" });
    expect(service().get(item.id).images.map(entry => entry.mediaId)).toEqual([image.id]);
    const again = service().update(item.id, { expectedVersion: service().get(item.id).version, text: "再改" }, owner);
    service().update(item.id, { expectedVersion: again.version, text: "又改" }, owner);
    expect(() => undo(again.undo)).toThrow("之后又有修改");
    expect(hidden.undo).toBeTruthy();
  });
  it("撤销删除：回到时间线", () => {
    const item = post("删了又后悔");
    const removed = service().remove(item.id, item.version, owner);
    undo(removed.undo);
    expect(service().get(item.id).deletedAt).toBeNull();
    expect(service().listPublic().items.map(entry => entry.id)).toEqual([item.id]);
  });
});

describe("时间线与展开成文章", () => {
  it("后台时间线按时间倒序分页，不重不漏；through 让第一页够到那一条", () => {
    const ids = Array.from({ length: 12 }, (_, index) => post(`第 ${index} 条`).id);
    const at = new Date(Date.now() - 1000);
    for (const id of ids) context.db.update(moments).set({ postedAt: at }).where(eq(moments.id, id)).run();
    const seen: string[] = [];
    let cursor = "";
    do { const page = service().listAdmin({ cursor, limit: 5 }); seen.push(...page.items.map(item => item.id)); cursor = page.nextCursor ?? ""; } while (cursor);
    expect(seen).toEqual([...ids].sort().reverse());
    const last = seen.at(-1)!;
    expect(service().listAdmin({ limit: 5, through: last }).items.map(item => item.id)).toContain(last);
    expect(() => parseMomentCursor("not-a-cursor")).toThrow("游标无效");
  });
  it("后台时间线可按仅自己可见、有图筛选；统计给出全部、公开、私密、本月和筛选结果", () => {
    const plain = post("没有图的公开小记");
    post("只给自己看的", { visibility: "private" });
    const pictured = post("带图的公开小记", { images: [use(image)] });
    post("带图的私密小记", { images: [use(other)], visibility: "private" });
    const binned = post("已删除的带图小记", { images: [use(image)] });
    service().remove(binned.id, binned.version, owner);
    const texts = (filter: "all" | "private" | "images") => service().listAdmin({ filter }).items.map(item => item.text).sort();
    expect(texts("all")).toEqual(["只给自己看的", "带图的公开小记", "带图的私密小记", "没有图的公开小记"].sort());
    expect(texts("private")).toEqual(["只给自己看的", "带图的私密小记"].sort());
    expect(texts("images")).toEqual(["带图的公开小记", "带图的私密小记"].sort());
    // A filtered timeline pages like the whole one, and never reaches outside its filter.
    const first = service().listAdmin({ filter: "private", limit: 1 });
    const second = service().listAdmin({ filter: "private", cursor: first.nextCursor!, limit: 1 });
    expect([...first.items, ...second.items].map(item => item.text).sort()).toEqual(texts("private"));
    expect(service().listAdmin({ filter: "private", through: pictured.id }).items.some(item => item.id === pictured.id)).toBe(false);
    // The month follows the site's time zone: a moment moved to last year leaves it.
    service().update(plain.id, { expectedVersion: plain.version, postedAt: "2020-01-01T00:00:00.000Z" }, owner);
    expect(service().summary()).toEqual({ total: 4, public: 2, private: 2, month: 3, matched: 4 });
    expect(service().summary({ filter: "private" })).toMatchObject({ matched: 2 });
    expect(service().summary({ filter: "images" })).toMatchObject({ matched: 2 });
  });
  it("展开成文章：文字逐行成段，行首记号转义，图片成图组；小记不变", () => {
    expect(momentMarkdown("# 不是标题\n\n- 不是列表\n1. 不是序号\n> 不是引用\n普通一行", [])).toBe("\\# 不是标题\n\n\\- 不是列表\n\n\\1. 不是序号\n\n\\> 不是引用\n\n普通一行");
    const item = post("第一行\n第二行", { images: [use(image), use(other)] });
    const article = service().toArticle(item.id, owner);
    expect(article.status).toBe("draft");
    expect(article.draft.markdown).toBe(`第一行\n\n第二行\n\n:::gallery{columns="2"}\n::image{src="/media/${image.id}" layout="normal" alt="描述" caption="" source=""}\n\n::image{src="/media/${other.id}" layout="normal" alt="描述" caption="" source=""}\n:::`);
    expect(service().get(item.id)).toMatchObject({ text: "第一行\n第二行", version: 1 });
  });
});
