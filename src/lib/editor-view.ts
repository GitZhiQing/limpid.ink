// Editor view preferences live in cookies as well as localStorage so the server can render the
// chosen layout on the first paint instead of switching to it after hydration.
export const EDITOR_VIEW_KEY = "limpid:editor-view";
export const EDITOR_SPLIT_KEY = "limpid:editor-split";
export const EDITOR_VIEW_COOKIE = "limpid-editor-view";
export const EDITOR_SPLIT_COOKIE = "limpid-editor-split";
export type EditorView = "edit" | "split" | "preview";
export const editorViews: EditorView[] = ["edit", "split", "preview"];
const MIN_SPLIT = 0.3, MAX_SPLIT = 0.7;

export const clampSplit = (value: number) => Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, Number.isFinite(value) ? value : 0.5));
export const normalizeEditorView = (value: string | undefined): EditorView => value === "split" || value === "preview" ? value : "edit";
export const normalizeEditorSplit = (value: string | undefined) => value ? clampSplit(Number(value)) : 0.5;
