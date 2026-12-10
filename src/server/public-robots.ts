import type { Metadata } from "next";
import { readConfig } from "./config";

/** Robots directives for a public page. With LIMPID_ALLOW_INDEXING=0 every public page is noindex,
 *  whatever the page itself would allow. A page that sets `robots` replaces the layout's directives
 *  rather than merging with them, so pages with their own rule must go through this too. */
export function publicRobots(page?: Metadata["robots"]): Metadata["robots"] {
  return readConfig().allowIndexing ? page : { index: false, follow: false };
}
