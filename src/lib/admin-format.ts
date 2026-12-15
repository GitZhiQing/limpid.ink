/** Publication and outstanding edits are distinct, even though the API encodes both in status. */
export const statusLabels = { draft: "草稿", published: "已发布", changed: "已发布 · 有未发布改动", withdrawn: "已撤回" } as const;
/** What a state means, for the tooltip where the short word is not enough. */
export const statusHints = { draft: "从未发布", published: "公开版就是当前草稿", changed: "有未发布的修改", withdrawn: "撤回了，公开页面不再显示" } as const;
