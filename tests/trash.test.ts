/// <reference types="vitest/globals" />
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { scratch } from "./support/scratch";
import { openDatabase, applyMigrations, type DatabaseContext } from "../src/server/db";
import { initializeAdmin } from "../src/server/admin-account";
import { articleService } from "../src/server/articles";
import { momentService } from "../src/server/moments";
import { mediaService, uploadsRoot, withMediaSnapshot } from "../src/server/media";
import { listTrash, adminOverview } from "../src/server/overview";
import { purgeTrash } from "../src/server/trash";
import { undoService } from "../src/server/undo";
import { draftValues } from "../src/lib/content";

let db: DatabaseContext, owner: string, bytes: Buffer;
beforeEach(async () => {
  db = openDatabase(path.join(scratch("trash"), "blog.sqlite"));
  applyMigrations(db);
  owner = await initializeAdmin(db, { email: "author@example.test", password: randomBytes(24).toString("base64url") });
  bytes = await sharp({ create: { width: 160, height: 90, channels: 3, background: "#416257" } }).png().toBuffer();
});
afterEach(() => db.sqlite.close());
const upload = (id = randomUUID()) => mediaService(db).upload({ id, name: "照片.png", type: "image/png", bytes }, owner);
const version = (item: { id: string; version: number }) => ({ id: item.id, expectedVersion: item.version });
const bin = () => listTrash(owner, db).map(item => ({ kind: item.kind, ...version(item) }));
const purge = (items = bin()) => purgeTrash({ confirm: true, items }, owner, db);

it("批量回收遇到在用图片时整批回滚；一次撤销恢复整批，旧凭证不跨版本生效", async () => {
  const media = mediaService(db), undo = undoService(db);
  const a = await upload(), b = await upload(), used = await upload();
  momentService(db).create({ id: randomUUID(), text: "仍引用", images: [{ mediaId: used.id }] }, owner);
  expect(() => media.recycleMany({ items: [version(a), version(used)] }, owner)).toThrow("引用");
  expect(media.get(a.id).item.version).toBe(a.version);
  expect(() => media.recycleMany({ items: [version(a), version(a)] }, owner)).toThrow();
  const first = media.recycleMany({ items: [version(a), version(b)] }, owner);
  expect(first.count).toBe(2); expect(bin()).toHaveLength(2);
  undo.apply(first.undo.id, owner); expect(bin()).toHaveLength(0);
  const again = media.recycleMany({ items: [a, b].map(x => version(media.get(x.id).item)) }, owner);
  media.restore(a.id, media.get(a.id).item.version, owner);
  media.recycle(a.id, media.get(a.id).item.version, owner);
  expect(() => undo.apply(again.undo.id, owner)).toThrow();
  expect(bin()).toHaveLength(2);
});

it("只接受已确认且版本一致的回收站项目，拒绝空列表、重复、未回收、已恢复和非作者请求", async () => {
  const svc = mediaService(db), a = await upload(), live = await upload();
  svc.recycle(a.id, a.version, owner);
  const [target] = bin();
  for (const input of [{ items: [target] }, { confirm: true, all: true }, { confirm: true, items: [] }, { confirm: true, items: [target, target] }]) {
    await expect(purgeTrash(input, owner, db)).rejects.toThrow();
  }
  await expect(purgeTrash({ confirm: true, items: [target] }, randomUUID(), db)).rejects.toMatchObject({ status: 403 });
  await expect(purge([target, { kind: "media", ...version(live) }])).rejects.toMatchObject({ status: 409 });
  await withMediaSnapshot(db, async () => { await expect(purge()).rejects.toMatchObject({ code: "STORAGE_BUSY" }); });
  svc.restore(a.id, target.expectedVersion, owner);
  await expect(purge([target])).rejects.toMatchObject({ status: 409 });
  svc.recycle(a.id, svc.get(a.id).item.version, owner);
  await expect(purge([target])).rejects.toMatchObject({ status: 409 });
  expect(bin()).toHaveLength(1);
  expect(existsSync(path.join(uploadsRoot(db), a.id, "original.png"))).toBe(true);
});

it("彻底删除文章和小记释放历史引用与旧网址，但保留素材；冲突时不误删其他项", async () => {
  const posts = articleService(db), moments = momentService(db), media = mediaService(db);
  const image = await upload();
  let post = posts.createArticle(owner);
  post = posts.saveDraft(post.id, { ...draftValues(post.draft), title: "首稿", slug: "test-old", markdown: `![图](/media/${image.id})` }, post.version, owner);
  post = posts.publish(post.id, post.draft.id, post.version, owner);
  post = posts.saveDraft(post.id, { ...draftValues(post.draft), slug: "test-new", markdown: "不再配图" }, post.version, owner);
  post = posts.publish(post.id, post.draft.id, post.version, owner);
  expect(db.sqlite.prepare("SELECT count(*) FROM redirects").pluck().get()).toBe(1);
  await expect(purge([{ kind: "article", ...version(post) }])).rejects.toMatchObject({ status: 409 });
  post = posts.unpublish(post.id, post.version, owner);
  const recycled = posts.recycle(post.id, post.version, owner);
  const moment = moments.create({ id: randomUUID(), text: "同一张配图", images: [{ mediaId: image.id }] }, owner);
  moments.remove(moment.id, moment.version, owner);
  expect(media.get(image.id).references).toHaveLength(2);
  const targets = bin();
  await expect(purge([targets[0], { ...targets[1], expectedVersion: 999 }])).rejects.toMatchObject({ status: 409 });
  expect(bin()).toHaveLength(2);
  const later = posts.createArticle(owner); posts.recycle(later.id, later.version, owner);
  expect(await purge(targets)).toEqual({ deleted: 2, pending: 0 });
  expect(bin().map(x => x.id)).toEqual([later.id]);
  expect(db.sqlite.prepare("SELECT count(*) FROM article_revisions WHERE article_id=?").pluck().get(post.id)).toBe(0);
  expect(db.sqlite.prepare("SELECT count(*) FROM redirects").pluck().get()).toBe(0);
  expect(db.sqlite.pragma("foreign_key_check")).toEqual([]);
  expect(media.get(image.id).references).toEqual([]);
  expect((await media.file(image.id)).data.equals(bytes)).toBe(true);
  expect(() => undoService(db).apply(recycled.undo!.id, owner)).toThrow();
  expect(() => moments.create({ id: moment.id, text: "迟到的重试" }, owner)).toThrow("彻底删除");
});

it("清理只移除指定图片的原图、各尺寸与修复副本，并释放相应配额", async () => {
  const svc = mediaService(db), image = await upload(), keep = await upload();
  const repaired = await svc.repair(image.id, image.version, owner, bytes);
  const undo = svc.recycle(image.id, repaired.version, owner).undo;
  const folder = path.join(uploadsRoot(db), image.id);
  expect(existsSync(folder)).toBe(true);
  expect(await purge()).toEqual({ deleted: 1, pending: 0 });
  expect(existsSync(folder)).toBe(false);
  expect(svc.list().usedBytes).toBe(keep.storedBytes);
  expect((await svc.file(keep.id)).data.equals(bytes)).toBe(true);
  expect(db.sqlite.prepare("SELECT count(*) FROM media_repairs").pluck().get()).toBe(0);
  expect(() => undoService(db).apply(undo.id, owner)).toThrow();
  await expect(svc.upload({ id: image.id, name: "重试.png", bytes, type: "image/png" }, owner)).rejects.toMatchObject({ status: 409 });
  expect(adminOverview(owner, db)).toMatchObject({ trash: 0, media: 1 });
});

it("不清理异常目录，预检失败不触碰其他文件或回收站记录", async () => {
  const svc = mediaService(db), a = await upload(), b = await upload();
  svc.recycleMany({ items: [version(a), version(b)] }, owner);
  const extra = path.join(uploadsRoot(db), b.id, "unmanaged");
  writeFileSync(extra, "untouched");
  await expect(purge()).rejects.toMatchObject({ status: 409 });
  expect(existsSync(extra)).toBe(true);
  expect(existsSync(path.join(uploadsRoot(db), a.id, "original.png"))).toBe(true);
  expect(listTrash(owner, db).every(item => !item.purging)).toBe(true);
  expect(bin()).toHaveLength(2);
});

it("文件已清除但数据库收尾中断时保留待清理项目和配额，只能重试，不能恢复或撤销", async () => {
  const svc = mediaService(db), image = await upload();
  const undo = svc.recycle(image.id, image.version, owner).undo;
  db.sqlite.exec("CREATE TEMP TRIGGER simulate_interruption BEFORE DELETE ON media BEGIN SELECT RAISE(ABORT, 'interrupted'); END");
  expect(await purge()).toEqual({ deleted: 0, pending: 1 });
  const [entry] = listTrash(owner, db);
  expect(entry.purging).toBe(true);
  expect(svc.list()).toMatchObject({ total: 0, usedBytes: image.storedBytes });
  expect(() => svc.restore(image.id, entry.version, owner)).toThrow();
  expect(() => undoService(db).apply(undo.id, owner)).toThrow();
  db.sqlite.exec("DROP TRIGGER simulate_interruption");
  expect(await purge()).toEqual({ deleted: 1, pending: 0 });
  expect(bin()).toEqual([]); expect(svc.list().usedBytes).toBe(0);
});
