/* "/admin" goes back to where the owner last was. The place is a cookie the admin writes as
   it moves; only admin paths are ever taken from it. */
export const PLACE_COOKIE = "limpid-admin-place";
const allowed = /^\/admin\/(data|posts|moments|media|comments|categories|tags|account|trash|settings)(\/[A-Za-z0-9_-]+)*$/;

/** The place to return to, from a cookie value; /admin/posts when there is none or it is not one. */
export function adminPlace(value: string | undefined | null) {
  if (!value) return "/admin/posts";
  try {
    const decoded = decodeURIComponent(value);
    const [path, query = ""] = decoded.split("?");
    if (!allowed.test(path) || query.length > 200 || /[\s<>"']/.test(query)) return "/admin/posts";
    return query ? `${path}?${query}` : path;
  } catch { return "/admin/posts"; }
}
