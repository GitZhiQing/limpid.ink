export type ArchiveFilters = { category: string; tags: string[]; month: string; q: string; order: "asc" | "desc"; page: number };
export type SearchParameters = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] ?? "" : value ?? "";

export function parseArchive(input: URLSearchParams | SearchParameters): ArchiveFilters {
  const get = (key: string) => input instanceof URLSearchParams ? input.get(key) ?? "" : first(input[key]);
  const all = (key: string) => input instanceof URLSearchParams ? input.getAll(key) : Array.isArray(input[key]) ? input[key] as string[] : input[key] ? [String(input[key])] : [];
  const month = get("month");
  const page = Number(get("page"));
  return {
    category: get("category").trim().slice(0, 100),
    tags: [...new Set(all("tag").map(tag => tag.trim().slice(0, 100)).filter(Boolean))].sort(),
    month: /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : "",
    q: get("q").trim().slice(0, 100),
    order: get("order") === "asc" ? "asc" : "desc",
    page: Number.isSafeInteger(page) && page >= 1 ? page : 1
  };
}

export function archiveHref(input: Partial<ArchiveFilters> = {}) {
  const parameters = new URLSearchParams();
  if (input.category) parameters.set("category", input.category);
  [...new Set(input.tags ?? [])].sort().forEach(tag => parameters.append("tag", tag));
  if (input.month) parameters.set("month", input.month);
  if (input.q?.trim()) parameters.set("q", input.q.trim());
  if (input.order === "asc") parameters.set("order", "asc");
  if (input.page && input.page > 1) parameters.set("page", String(input.page));
  const query = parameters.toString();
  return `/archive${query ? `?${query}` : ""}`;
}
