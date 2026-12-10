import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync } from "node:fs";
import { mkdir, open, readFile } from "node:fs/promises";
import path from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { visit } from "unist-util-visit";
import { frontmatterSchema, type ImportSummary, type ImportResult } from "@/lib/transfer";
import { slugSchema, type DraftInput } from "@/lib/content";
import { getDatabase, type DatabaseContext } from "./db";
import { adminOwner, articles, articleRevisions, categories, tags, revisionTags, contentImports, auditLog, redirects } from "./db/schema";
import { articleService } from "./articles";
import { mediaService } from "./media";
import { AppError, conflict } from "./errors";
import { markdownParser, localMediaId } from "./image-syntax";
import { validateMarkdown } from "./markdown";
import { createTaxonomy } from "./taxonomy";
import { packArchive, unpackArchive, safeArchiveName, MAX_TRANSFER_BYTES, type ArchiveFiles } from "./portable-archive";

const hash = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
const working = new Set<string>();
const metadataOf = frontmatterSchema;
export function parseMarkdownFile(bytes: Buffer, name = "article.md") {
  if (bytes.length > 256 * 1024) throw new AppError(413, "MARKDOWN_TOO_LARGE", "单篇 Markdown 最多256KiB。");
  let source: string;
  try { source = new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"); }
  catch { throw new AppError(400, "INVALID_ENCODING", "Markdown 必须是有效 UTF-8。"); }
  const metadata: Record<string, unknown> = {};
  if (source.startsWith("---\n")) {
    const end = source.indexOf("\n---\n", 4); if (end < 0 || end > 16384) throw new AppError(400, "INVALID_FRONTMATTER", "frontmatter 缺少结束线或超限。");
    for (const line of source.slice(4, end).split("\n")) {
      if (!line.trim() || line.trim().startsWith("#")) continue;
      const match = /^([a-zA-Z]+):\s*(.*?)\s*$/.exec(line); if (!match || Object.hasOwn(metadata, match[1])) throw new AppError(400, "INVALID_FRONTMATTER", "frontmatter 仅支持唯一的单行属性，不接受执行型或嵌套 YAML。");
      const value = match[2];
      if (/^[\["{]/.test(value) || ["true", "false", "null"].includes(value)) { try { metadata[match[1]] = JSON.parse(value); } catch { throw new AppError(400, "INVALID_FRONTMATTER", "数组和引号属性请使用 JSON 写法。"); } }
      else if (/^[!&*|>]/.test(value)) throw new AppError(400, "INVALID_FRONTMATTER", "不接受 YAML 标签、别名或多行属性。");
      else metadata[match[1]] = value;
    }
    source = source.slice(end + 5).replace(/^\n/, "");
  }
  const parsed = metadataOf.parse(metadata);
  const stem = path.posix.basename(name).replace(/\.md$/i, "");
  return { metadata: { ...parsed, slug: parsed.slug ?? (slugSchema.safeParse(stem).success ? stem : `import-${randomUUID().slice(0, 8)}`) }, markdown: source };
}
// Change only parsed image destinations / image definitions / whitelist directive src,
// never regex-rewrite code blocks, captions, alt text or arbitrary occurrences in prose.
export function rewriteImageDestinations(source: string, resolve: (url: string) => string) {
  const tree = markdownParser.parse(source); const replacements: { start: number; end: number; text: string }[] = [];
  const imageDefinitions = new Set<string>(); visit(tree, "imageReference", node => { imageDefinitions.add(node.identifier.toLowerCase()); });
  visit(tree, node => {
    const url = node.type === "image" ? node.url : node.type === "definition" && imageDefinitions.has(node.identifier.toLowerCase()) ? node.url : node.type === "leafDirective" && node.name === "image" ? node.attributes?.src : null;
    if (!url || node.position?.start.offset === undefined || node.position.end.offset === undefined) return;
    const target = resolve(url); if (target === url) return;
    const start = node.position.start.offset, end = node.position.end.offset, original = source.slice(start, end);
    let updated: string;
    if (node.type === "leafDirective") updated = original.replace(/(\bsrc\s*=\s*)("[^"]*"|'[^']*'|[^\s}]+)/, `$1"${target}"`);
    else {
      let depth = 0, bracket = -1;
      for (let index = original.indexOf("["); index >= 0 && index < original.length; index++) {
        if (original[index] === "\\") { index++; continue; }
        if (original[index] === "[") depth++;
        if (original[index] === "]" && --depth === 0) { bracket = index; break; }
      }
      const separator = node.type === "image" ? "(" : ":";
      if (bracket < 0 || original[bracket + 1] !== separator) throw new AppError(400, "IMAGE_REWRITE_FAILED", "不能安全定位图片链接。");
      let location = bracket + 2; while (/\s/.test(original[location] ?? "") && location < original.length) location++;
      if (original[location] === "<") location++;
      if (original.slice(location, location + url.length) !== url) throw new AppError(400, "IMAGE_REWRITE_FAILED", "图片路径需要标准写法或URL编码，不能通过改写图注猜测链接。");
      updated = original.slice(0, location) + target + original.slice(location + url.length);
    }
    replacements.push({ start, end, text: updated });
  });
  for (const edit of replacements.sort((a, b) => b.start - a.start)) source = source.slice(0, edit.start) + edit.text + source.slice(edit.end);
  return source;
}
const exportManifestSchema = z.object({ format: z.literal("limpid-content-v1"), files: z.array(z.object({ path: z.string(), sha256: z.string().regex(/^[a-f0-9]{64}$/), bytes: z.number().int().nonnegative() }).strict()).max(1500), taxonomy: z.array(z.object({ kind: z.enum(["category", "tag"]), slug: slugSchema, name: z.string().max(40) }).strict()).max(2000) }).strict();
type Plan = { posts: { title: string; slug: string; markdown: string; category: string | null; tags: string[]; pinned: boolean; publishedAt: string | null; renamed: boolean }[]; images: { path: string; id: string; name: string; mime: string }[]; taxonomy: { kind: "category" | "tag"; slug: string; name: string }[]; warnings: string[] };
function importPath(context: DatabaseContext, id: string) {
  z.uuid().parse(id); const root = path.join(path.dirname(context.filename), "imports");
  for (const directory of [root, path.dirname(root)]) if (existsSync(directory) && lstatSync(directory).isSymbolicLink()) throw new AppError(400, "UNSAFE_IMPORT_PATH", "导入路径不能是符号链接。");
  return path.join(root, id, "source.tar.gz");
}
export function contentTransferService(context = getDatabase()) {
  function owner(actor: string) { if (!context.db.select().from(adminOwner).where(eq(adminOwner.userId, actor)).get()) throw new AppError(403, "FORBIDDEN", "没有内容迁移权限。"); }
  function log(actor: string, action: string, id: string) { context.db.insert(auditLog).values({ id: randomUUID(), actorId: actor, action, resourceId: id, createdAt: new Date() }).run(); }
  async function exportContent(scope: "published" | "draft" | "all", ids: string[], actor: string) {
    owner(actor); z.enum(["published", "draft", "all"]).parse(scope); z.array(z.uuid()).max(100).parse(ids);
    const rows = context.db.select().from(articles).where(ids.length ? inArray(articles.id, ids) : undefined).all();
    if (rows.length > 100) throw new AppError(413, "EXPORT_BATCH_LIMIT", "单次最多100篇，请选择文章分批导出；未截断内容。");
    const selected = context.db.transaction(() => rows.flatMap(row => {
      const revisionIds = scope === "all" ? [...new Set([row.draftRevisionId, row.publishedRevisionId].filter(Boolean) as string[])] : [scope === "published" ? row.publishedRevisionId : row.draftRevisionId].filter(Boolean) as string[];
      return revisionIds.map(id => {
        const revision = context.db.select().from(articleRevisions).where(and(eq(articleRevisions.id, id), eq(articleRevisions.articleId, row.id))).get()!;
        const category = revision.categoryId ? context.db.select().from(categories).where(eq(categories.id, revision.categoryId)).get() : null;
        const tagRows = context.db.select({ slug: tags.slug, name: tags.name }).from(revisionTags).innerJoin(tags, eq(tags.id, revisionTags.tagId)).where(eq(revisionTags.revisionId, id)).all();
        return { row, revision, category, tagRows };
      });
    }));
    const files: ArchiveFiles = new Map(), imageMap = new Map<string, string>(), taxonomy = new Map<string, Plan["taxonomy"][number]>();
    let total = 0;
    for (const item of selected) {
      const markdown = rewriteImageDestinations(item.revision.markdown, url => { const id = localMediaId(url); if (!id) return url; const info = mediaService(context).get(id).item; const extension = info.mime === "image/jpeg" ? "jpg" : info.mime.split("/")[1]; const name = `media/${id}.${extension}`; imageMap.set(id, name); return `../${name}`; });
      const values = { title: item.revision.title, slug: item.revision.slug, category: item.category?.slug ?? null, tags: item.tagRows.map(tag => tag.slug), pinned: item.revision.pinned, publishedAt: item.row.firstPublishedAt?.toISOString() ?? item.revision.publishedAt?.toISOString() ?? null };
      const metadata = Object.entries(values).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join("\n");
      const data = Buffer.from(`---\n${metadata}\n---\n\n${markdown}`); files.set(`posts/${item.revision.id}.md`, data); total += data.length;
      if (item.category) taxonomy.set(`category:${item.category.slug}`, { kind: "category", name: item.category.name, slug: item.category.slug });
      for (const tag of item.tagRows) taxonomy.set(`tag:${tag.slug}`, { kind: "tag", ...tag });
    }
    for (const [id, name] of imageMap) { const data = (await mediaService(context).file(id)).data; total += data.length; if (total > MAX_TRANSFER_BYTES) throw new AppError(413, "TRANSFER_TOO_LARGE", "配图包超出128MiB，请分批导出。"); files.set(name, data); }
    files.set("manifest.json", Buffer.from(JSON.stringify({ format: "limpid-content-v1", files: [...files].map(([name, data]) => ({ path: name, sha256: hash(data), bytes: data.length })), taxonomy: [...taxonomy.values()] }, null, 2)));
    const data = packArchive(files); log(actor, "content.export", scope); return { data, articles: selected.length, images: imageMap.size };
  }
  async function prepare(input: ArchiveFiles | Buffer, actor: string): Promise<ImportSummary> {
    owner(actor); const files = Buffer.isBuffer(input) ? unpackArchive(input) : input;
    let total = 0; for (const [name, bytes] of files) { safeArchiveName(name); total += bytes.length; } if (total > MAX_TRANSFER_BYTES || files.size > 1500) throw new AppError(413, "TRANSFER_TOO_LARGE", "导入体积或数量超限。");
    const taxonomy: Plan["taxonomy"] = [];
    if (files.has("manifest.json")) {
      const manifest = exportManifestSchema.parse(JSON.parse(files.get("manifest.json")!.toString("utf8")));
      const names = [...files.keys()].filter(name => name !== "manifest.json").sort();
      if (JSON.stringify(names) !== JSON.stringify(manifest.files.map(item => item.path).sort()) || manifest.files.some(item => !files.has(item.path) || files.get(item.path)!.length !== item.bytes || hash(files.get(item.path)!) !== item.sha256)) throw new AppError(400, "CONTENT_CHECKSUM_FAILED", "内容包清单、文件或哈希不一致。");
      taxonomy.push(...manifest.taxonomy);
    }
    const md = [...files].filter(([name]) => /\.md$/i.test(name));
    if (!md.length || md.length > 100) throw new AppError(400, "INVALID_IMPORT", "每次请导入1–100篇 Markdown 文件。");
    const plan: Plan = { posts: [], images: [], taxonomy, warnings: [] }, imageMap = new Map<string, string>(), slugs = new Set<string>();
    for (const [name, bytes] of md) {
      const parsed = parseMarkdownFile(bytes, name); let slug = parsed.metadata.slug;
      const collision = context.db.select().from(articles).where(eq(articles.slug, slug)).get() || context.db.select().from(articles).where(eq(articles.draftSlug, slug)).get() || context.db.select().from(redirects).where(eq(redirects.fromSlug, slug)).get() || slugs.has(slug);
      if (collision) slug = `${slug.slice(0, 82)}-import-${randomUUID().slice(0, 8)}`; slugs.add(slug);
      const markdown = rewriteImageDestinations(parsed.markdown, url => {
        if (/^https?:\/\//i.test(url)) { plan.warnings.push("外部图片仅保留地址，不进行服务器远程抓取或冒充已打包。"); return url; }
        const existing = localMediaId(url); if (existing) { mediaService(context).get(existing); return url; }
        let decoded: string; try { decoded = decodeURIComponent(url); } catch { throw new AppError(400, "INVALID_IMAGE_SOURCE", "图片路径编码无效。"); }
        const imagePath = path.posix.normalize(path.posix.join(path.posix.dirname(name), decoded)); safeArchiveName(imagePath);
        const image = files.get(imagePath); if (!image || image.length > 10 * 1024 ** 2) throw new AppError(400, "IMPORT_IMAGE_MISSING", "相对图片没有完整配图或超过10MiB；未导入文章。");
        const mime = /\.jpe?g$/i.test(imagePath) ? "image/jpeg" : /\.png$/i.test(imagePath) ? "image/png" : /\.webp$/i.test(imagePath) ? "image/webp" : "";
        if (!mime) throw new AppError(400, "UNSUPPORTED_IMAGE", "配图只接受 JPEG、PNG、WebP。");
        let id = imageMap.get(imagePath); if (!id) { id = randomUUID(); imageMap.set(imagePath, id); plan.images.push({ path: imagePath, id, name: path.posix.basename(imagePath), mime }); }
        return `/media/${id}`;
      });
      validateMarkdown(markdown);
      plan.posts.push({ ...parsed.metadata, slug, markdown, renamed: !!collision });
      for (const [kind, taxSlugs] of [["category", parsed.metadata.category ? [parsed.metadata.category] : []], ["tag", parsed.metadata.tags]] as const) for (const tax of taxSlugs) if (!plan.taxonomy.some(item => item.kind === kind && item.slug === tax)) plan.taxonomy.push({ kind, slug: tax, name: tax.slice(0, 40) });
    }
    plan.warnings = [...new Set(plan.warnings)];
    const id = randomUUID(), archive = packArchive(files), digest = hash(archive), filename = importPath(context, id);
    await mkdir(path.dirname(filename), { recursive: true, mode: 0o700 }); const handle = await open(filename, "wx", 0o600); try { await handle.writeFile(archive); await handle.sync(); } finally { await handle.close(); }
    context.db.insert(contentImports).values({ id, actorId: actor, state: "prepared", sourceHash: digest, plan: JSON.stringify(plan), createdAt: new Date() }).run(); log(actor, "content.import-prepare", id);
    return { id, digest, articles: plan.posts.map(item => ({ title: item.title, slug: item.slug, renamed: item.renamed })), media: plan.images.length, taxonomy: plan.taxonomy.filter(item => !context.db.select().from(item.kind === "category" ? categories : tags).where(eq(item.kind === "category" ? categories.slug : tags.slug, item.slug)).get()).length, warnings: plan.warnings };
  }
  async function commit(id: string, digest: string, actor: string): Promise<ImportResult> {
    owner(actor); z.uuid().parse(id);
    const job = context.db.select().from(contentImports).where(and(eq(contentImports.id, id), eq(contentImports.actorId, actor))).get();
    if (!job || job.sourceHash !== digest) throw conflict("导入确认对象不存在或已变化。");
    if (job.state === "completed") return { ...JSON.parse(job.result!), repeated: true };
    if (working.has(id)) throw conflict("此导入正在执行，请等待结果。"); working.add(id);
    try {
      const data = await readFile(importPath(context, id)); if (hash(data) !== digest) throw conflict("暂存导入包已变化，不能导入。");
      const files = unpackArchive(data), plan = JSON.parse(job.plan) as Plan;
      context.db.update(contentImports).set({ state: "processing" }).where(eq(contentImports.id, id)).run();
      for (const image of plan.images) {
        const bytes = files.get(image.path)!;
        try { await mediaService(context).upload({ id: image.id, name: image.name, type: image.mime, bytes }, actor); }
        catch (error) { const existing = context.sqlite.prepare("SELECT hash, state FROM media WHERE id=? AND created_by=?").get(image.id, actor) as { hash: string; state: string } | undefined; if (!existing || existing.hash !== hash(bytes) || !["processing", "failed"].includes(existing.state)) throw error; await mediaService(context).repair(image.id, mediaService(context).get(image.id).item.version, actor, bytes); }
      }
      return context.db.transaction(() => {
        const taxIds = new Map<string, string>();
        for (const item of plan.taxonomy) { const table = item.kind === "category" ? categories : tags; const before = context.db.select().from(table).where(eq(table.slug, item.slug)).get(); const tax = before ?? createTaxonomy({ kind: item.kind, slug: item.slug, name: item.name }, context, actor); taxIds.set(`${item.kind}:${item.slug}`, tax.id); }
        const articleIds: string[] = [];
        for (const item of plan.posts) {
          let article = articleService(context).createArticle(actor);
          const draft: DraftInput = { title: item.title, slug: item.slug, markdown: item.markdown, categoryId: item.category ? taxIds.get(`category:${item.category}`)! : null, tagIds: item.tags.map(tag => taxIds.get(`tag:${tag}`)!), pinned: item.pinned, publishedAt: item.publishedAt };
          article = articleService(context).saveDraft(article.id, draft, article.version, actor); articleIds.push(article.id);
        }
        const result: ImportResult = { id, articleIds, mediaIds: plan.images.map(item => item.id), published: false, repeated: false };
        context.db.update(contentImports).set({ state: "completed", result: JSON.stringify(result) }).where(eq(contentImports.id, id)).run(); log(actor, "content.import", id); return result;
      }, { behavior: "immediate" });
    } catch (error) { context.db.update(contentImports).set({ state: "failed" }).where(eq(contentImports.id, id)).run(); throw error; }
    finally { working.delete(id); }
  }
  return { exportContent, prepare, commit };
}
