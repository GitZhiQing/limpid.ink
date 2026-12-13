"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api-client";
import { live, type Category, type TaxonomyOverview, type Term, type TermKind } from "@/lib/taxonomy";
import type { TaxonomyItem } from "@/lib/content";

/* Categories and tags as the editor needs them: live items with counts and match keys, shared with
   the sidebar and the tag table through one query, so a tag made in one place shows everywhere. */

export const taxonomyKey = ["taxonomy", "full"] as const;
export function useTaxonomy(initial?: TaxonomyOverview) {
  return useQuery({ queryKey: taxonomyKey, queryFn: () => apiRequest<TaxonomyOverview>("/api/admin/taxonomy?full=1"), initialData: initial, staleTime: 30_000 });
}

/** Create a category or tag; the server returns an existing one when the name is really the same.
 *  The new item is added to the cached lists at once, so it can be shown before the next fetch. */
export function useCreateTerm() {
  const client = useQueryClient();
  return async (kind: TermKind, name: string, slug?: string): Promise<TaxonomyItem & { existing: boolean }> => {
    const created = await apiRequest<TaxonomyItem & { version: number; existing: boolean }>("/api/admin/taxonomy", { method: "POST", body: JSON.stringify({ kind, name, ...(slug ? { slug } : {}) }) });
    client.setQueryData<TaxonomyOverview>(taxonomyKey, data => {
      if (!data || created.existing) return data;
      const base: Term = { id: created.id, name: created.name, slug: created.slug, version: created.version, count: 0, publicCount: 0, references: 0, lastUsedAt: null, mergedInto: null, key: created.name.toLowerCase(), pinyin: "" };
      return kind === "category"
        ? { ...data, categories: [...data.categories, { ...base, position: Math.max(-1, ...data.categories.map(item => item.position)) + 1 } as Category] }
        : { ...data, tags: [...data.tags, base] };
    });
    void client.invalidateQueries({ queryKey: taxonomyKey });
    void client.invalidateQueries({ queryKey: ["overview"] });
    return created;
  };
}

export const liveCategories = (data: TaxonomyOverview | undefined) => live(data?.categories ?? []);
export const liveTags = (data: TaxonomyOverview | undefined) => live(data?.tags ?? []);
