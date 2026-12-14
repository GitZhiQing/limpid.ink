/* How the home page orders its articles. Shared by the home page and the settings, so the list the
   settings show is the order readers get. Dates are ISO strings in UTC, which sort as text. */

/** The rest of the home page: newest first by update or by first publication. */
export type HomeOrder = "updated" | "published";
/** The pinned articles: by either date, or in an order set by hand. */
export type PinnedOrder = HomeOrder | "custom";
export type DatedArticle = { id: string; publishedAt: string; updatedAt: string };
/** A pinned public article as the settings list it. */
export type HomePinned = DatedArticle & { title: string };

/** Newest first by the chosen date; equal dates by id, as the queries do. */
export function byDate<T extends DatedArticle>(items: T[], order: HomeOrder) {
  const key = order === "published" ? "publishedAt" : "updatedAt";
  return [...items].sort((a, b) => b[key].localeCompare(a[key]) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The pinned articles in home page order. Custom: the saved order first; articles pinned since it was
 *  saved follow, newest update first. Saved ids that are no longer pinned are skipped. */
export function orderPinned<T extends DatedArticle>(items: T[], order: PinnedOrder, ids: string[]) {
  if (order !== "custom") return byDate(items, order);
  const place = new Map(ids.map((id, index) => [id, index]));
  const placed = items.filter(item => place.has(item.id)).sort((a, b) => place.get(a.id)! - place.get(b.id)!);
  return [...placed, ...byDate(items.filter(item => !place.has(item.id)), "updated")];
}

/** Which date a home list shows: the one it is sorted by; a hand-made order shows the rest's. */
export const shownDate = (order: PinnedOrder, rest: HomeOrder): HomeOrder => order === "custom" ? rest : order;
