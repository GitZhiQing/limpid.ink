import { z } from "zod";
import { sameKey } from "./slug";

/* Categories and tags as the admin sees them (plan section 6). Both can be merged into another one of
   their kind; a merged item keeps its name and address and points at its target, so old revisions
   and old archive links still resolve. Only items that are not merged are offered anywhere. */

export type TermKind = "category" | "tag";
export type Term = {
  id: string; name: string; slug: string; version: number;
  /** Live articles (not in the recycle bin) whose current draft uses it, aliases included. */
  count: number;
  /** Articles whose public version uses it, aliases included. */
  publicCount: number;
  /** Article revisions of any kind that use it directly (drafts, public versions, history). */
  references: number;
  /** When an article draft using it was last saved; null when none does. */
  lastUsedAt: string | null;
  /** Where this one was merged into; null when it is a live item. */
  mergedInto: string | null;
  /** Folded name for "really the same" (see sameKey). */
  key: string;
  /** Full pinyin and initials of the name, for matching what is typed: "zi tuo guan|ztg". */
  pinyin: string;
};
export type Category = Term & { position: number };
export type TaxonomyOverview = { categories: Category[]; tags: Term[] };

export const termName = z.string().trim().min(1, "请填写名称。").max(40, "名称最多 40 个字。");
export const termSlug = z.string().trim().max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "网址名只能用小写字母、数字和单个连字符。");
export const createTermSchema = z.object({ kind: z.enum(["category", "tag"]), name: termName, slug: termSlug.optional() }).strict();
export const changeTermSchema = z.object({
  kind: z.enum(["category", "tag"]),
  expectedVersion: z.number().int().positive(),
  name: termName.optional(),
  slug: termSlug.optional()
}).strict();
export const mergeTermsSchema = z.object({ kind: z.enum(["category", "tag"]), ids: z.array(z.uuid()).min(1).max(100), into: z.uuid() }).strict();
export const unmergeTermSchema = z.object({ kind: z.enum(["category", "tag"]), expectedVersion: z.number().int().positive() }).strict();
export const orderCategoriesSchema = z.object({ ids: z.array(z.uuid()).min(1).max(500) }).strict();
export const deleteTermsSchema = z.object({ kind: z.enum(["category", "tag"]), ids: z.array(z.uuid()).min(1).max(500) }).strict();

/** Live items only, in their display order. */
export const live = <T extends Term>(items: T[]) => items.filter(item => !item.mergedInto);

/** How close two names are, for the "可能重复" list and the tag input's warnings:
 *  "same" — really the same (sameKey); "near" — the same pinyin, or Latin words of five letters or
 *  more that differ by one letter; null — different. */
export function nameDistance(a: Pick<Term, "name" | "key" | "pinyin">, b: Pick<Term, "name" | "key" | "pinyin">): "same" | "near" | null {
  if (a.key === b.key) return "same";
  const full = (term: Pick<Term, "pinyin">) => term.pinyin.split("|")[0].replace(/\s+/g, "");
  if (full(a) && full(a) === full(b) && /\p{Script=Han}/u.test(a.name + b.name)) return "near";
  if (/^[a-z0-9]{5,}$/.test(a.key) && /^[a-z0-9]{5,}$/.test(b.key) && oneEditApart(a.key, b.key)) return "near";
  return null;
}
function oneEditApart(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/** Whether `query` matches a term by name, address, full pinyin or initials; 2 at the start, 1 inside,
 *  0 not at all. */
export function matchTerm(term: Pick<Term, "name" | "slug" | "pinyin">, query: string) {
  const q = query.trim().toLowerCase().replace(/^#/, "");
  if (!q) return 0;
  const [full = "", initials = ""] = term.pinyin.split("|");
  const joined = full.replace(/\s+/g, "");
  const name = term.name.toLowerCase(), compact = q.replace(/\s+/g, "");
  if (name.startsWith(q) || term.slug.startsWith(compact) || joined.startsWith(compact) || initials.startsWith(compact)) return 2;
  if (name.includes(q) || term.slug.includes(compact) || joined.includes(compact)) return 1;
  return 0;
}

/** Groups of live tags that look like duplicates of each other, the most used first in each group. */
export function likelyDuplicates(items: Term[]) {
  const pool = live(items);
  const groups: Term[][] = [];
  const seen = new Set<string>();
  for (const item of pool) {
    if (seen.has(item.id)) continue;
    const group = [item, ...pool.filter(other => other.id !== item.id && !seen.has(other.id) && nameDistance(item, other))];
    if (group.length < 2) continue;
    for (const member of group) seen.add(member.id);
    groups.push(group.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)));
  }
  return groups;
}

export { sameKey };
