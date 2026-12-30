"use client";

import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api-client";
import { canLeaveEditor } from "@/lib/editor-navigation";
import type { ArticleData } from "@/lib/content";
import { useToast } from "../ui/toast";

export const overviewKey = ["overview"] as const;

/** Creates an empty draft and opens it; shared by the rail, the list and the empty pane. */
export function useNewArticle() {
  const router = useRouter();
  const client = useQueryClient();
  const toast = useToast();
  const create = useMutation({ mutationFn: () => apiRequest<ArticleData>("/api/admin/posts", { method: "POST", body: "{}" }) });
  return {
    pending: create.isPending,
    async run() {
      if (create.isPending || !await canLeaveEditor()) return;
      try {
        const article = await create.mutateAsync();
        void client.invalidateQueries({ queryKey: ["admin-posts"] }); void client.invalidateQueries({ queryKey: overviewKey });
        router.push(`/admin/posts/${article.id}`);
      } catch (failure) { toast.show({ message: failure instanceof Error ? failure.message : "没能新建文章。", tone: "error" }); }
    }
  };
}
