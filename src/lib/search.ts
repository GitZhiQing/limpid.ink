/** One hit of the admin-wide search (the ⌘K menu). `href` opens it in the admin as it is today. */
export type SearchHit = { id: string; title: string; detail: string; href: string };
export type SearchResults = {
  query: string;
  articles: SearchHit[];
  moments: SearchHit[];
  categories: SearchHit[];
  tags: SearchHit[];
  media: SearchHit[];
};
export const SEARCH_LIMIT = 6;
export const SEARCH_QUERY_MAX = 100;
