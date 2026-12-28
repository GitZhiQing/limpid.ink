import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { aboutMarkdownSchema, settingsSchema, defaultSettings, type AboutData, type SettingsData } from "@/lib/management";
import { getDatabase, type DatabaseContext } from "./db";
import { adminOwner, auditLog, siteSettings } from "./db/schema";
import { AppError, conflict } from "./errors";
import { validateMarkdown } from "./markdown";
import { documentMediaIds } from "./image-syntax";
import { assertMediaReady, setSettingsMedia } from "./media";
import { setViewRecording } from "./visit-stats";

// Only the published text belongs to SettingsData. The optional private snapshot lives
// alongside it in the same SQLite row, never in the settings form or public layout.
const editorSchema = z.object({
  version: z.number().int().positive(),
  draft: z.object({ markdown: aboutMarkdownSchema, mediaIds: z.array(z.uuid()) }).optional()
});
type Site = { settings: SettingsData; editor: z.infer<typeof editorSchema> };
function readSite(context: DatabaseContext): Site {
  const row = context.db.select().from(siteSettings).where(eq(siteSettings.singleton, 1)).get();
  if (!row) return { settings: { values: { ...defaultSettings }, version: 0, updatedAt: null }, editor: { version: 1 } };
  // Legacy keys that are no longer settings are dropped when reading; a later save writes none of them.
  const { homePinnedCount: _, aboutEditor, subtitle: _subtitle, ...saved } = JSON.parse(row.value);
  const { homeOrder, homePinnedOrder, homePinnedIds, lineBreaks, pageViews, commentsEnabled, agentSkills } = defaultSettings;
  const values = settingsSchema.parse({ homeOrder, homePinnedOrder, homePinnedIds, lineBreaks, pageViews, commentsEnabled, agentSkills, ...saved });
  return {
    settings: { values, version: row.version, updatedAt: row.version ? row.updatedAt.toISOString() : null },
    editor: editorSchema.parse(aboutEditor ?? { version: 1 })
  };
}

export function readSettings(context: DatabaseContext = getDatabase()): SettingsData {
  return readSite(context).settings;
}
function aboutData({ settings, editor }: Site): AboutData {
  return { version: editor.version, markdown: editor.draft?.markdown ?? settings.values.aboutMarkdown, changed: !!editor.draft };
}
export function readAbout(context: DatabaseContext = getDatabase()) {
  return aboutData(readSite(context));
}

// Read the latest sibling state under the write lock. Draft saves do not change the settings
// version; publication does, so an older settings client cannot overwrite a newer public page.
function writeSite(context: DatabaseContext, actorId: string, action: "settings.save" | "about.save" | "about.publish", edit: (site: Site) => boolean) {
  return context.db.transaction(tx => {
    if (!tx.select().from(adminOwner).where(eq(adminOwner.userId, actorId)).get()) throw new AppError(403, "FORBIDDEN", "没有站点管理权限。");
    const site = readSite(context);
    if (!edit(site)) return site;
    const { settings, editor } = site;
    const now = new Date();
    if (action !== "about.save") {
      settings.version++;
      settings.updatedAt = now.toISOString();
    }
    const record = {
      value: JSON.stringify({ ...settings.values, aboutEditor: editor.version > 1 ? editor : undefined }),
      version: settings.version, updatedAt: settings.updatedAt ? new Date(settings.updatedAt) : now
    };
    tx.insert(siteSettings).values({ singleton: 1, ...record }).onConflictDoUpdate({ target: siteSettings.singleton, set: record }).run();
    const general = action === "settings.save";
    tx.insert(auditLog).values({ id: randomUUID(), actorId, action, resourceId: general ? "site" : "about", details: JSON.stringify({ version: general ? settings.version : editor.version }), createdAt: now }).run();
    return site;
  }, { behavior: "immediate" });
}

export function saveSettings(input: unknown, expectedVersion: number, actorId: string, context = getDatabase()): SettingsData {
  const values = settingsSchema.parse(input);
  z.number().int().nonnegative().parse(expectedVersion);
  return writeSite(context, actorId, "settings.save", ({ settings, editor }) => {
    if (settings.version !== expectedVersion) throw conflict("设置已在另一个窗口更新。本地输入已保留，请重新加载后核对。", { currentVersion: settings.version });
    if (settings.version && JSON.stringify(values) === JSON.stringify(settings.values)) return false;
    // Older clients can still supply published text, but cannot replace a pending draft.
    if (values.aboutMarkdown !== settings.values.aboutMarkdown) {
      if (editor.draft) throw conflict("关于页有未发布的修改，请到文章列表中更新。", { currentVersion: settings.version });
      setSettingsMedia(context, documentMediaIds(validateMarkdown(values.aboutMarkdown)));
      editor.version++;
    }
    if (values.pageViews !== settings.values.pageViews) setViewRecording(context, values.pageViews);
    settings.values = values;
    return true;
  }).settings;
}

function checkAboutVersion(site: Site, expected: number) {
  if (site.editor.version !== expected) throw conflict("关于页已在另一个窗口更新。", { currentVersion: site.editor.version });
}
export function saveAboutDraft(markdown: string, expectedVersion: number, actorId: string, context = getDatabase()) {
  aboutMarkdownSchema.parse(markdown);
  return aboutData(writeSite(context, actorId, "about.save", site => {
    checkAboutVersion(site, expectedVersion);
    if (markdown === aboutData(site).markdown) return false;
    const mediaIds = documentMediaIds(validateMarkdown(markdown));
    assertMediaReady(context, mediaIds, false);
    site.editor = { version: expectedVersion + 1, draft: markdown === site.settings.values.aboutMarkdown ? undefined : { markdown, mediaIds } };
    return true;
  }));
}
export function publishAbout(expectedVersion: number, actorId: string, context = getDatabase()) {
  return aboutData(writeSite(context, actorId, "about.publish", site => {
    checkAboutVersion(site, expectedVersion);
    const draft = site.editor.draft;
    if (!draft) return false;
    setSettingsMedia(context, documentMediaIds(validateMarkdown(draft.markdown)));
    site.settings.values.aboutMarkdown = draft.markdown;
    site.editor = { version: expectedVersion + 1 };
    return true;
  }));
}
