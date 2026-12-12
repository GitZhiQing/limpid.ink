/** What a reversible write returns alongside its result: undo it with POST /api/admin/undo/:id
 *  until `expiresAt`. The page offers it for a few seconds; the server allows a little longer. */
export type UndoToken = { id: string; expiresAt: string };
export type WithUndo<T> = T & { undo?: UndoToken };
