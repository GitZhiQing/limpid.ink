"use client";

import type { EditorView } from "@codemirror/view";
import { EditorSelection } from "@codemirror/state";
import { galleryColumns, imagesMarkdown } from "@/lib/media";
import { AnchoredPopover } from "../ui/popover";
import { ImageChooser, asUse } from "../ui/image-chooser";
import { insertImages } from "./markdown-commands";
import { uploadAtCaret } from "./image-uploads";

/* Inserting an image no longer opens a dialog (plan 5.3): `/图片` opens this popover at the caret.
   One image is inserted on its own; several become a gallery. Uploads go through the same card as
   pasting, at the caret. */

export function ImageInsert({ view, at, onClose }: { view: EditorView | null; at: number | null; onClose: () => void }) {
  if (!view) return null;
  const anchor = () => {
    const coords = at === null ? null : view.coordsAtPos(Math.min(at, view.state.doc.length));
    return coords ? new DOMRect(coords.left, coords.top, 1, coords.bottom - coords.top) : new DOMRect();
  };
  const caret = () => EditorSelection.cursor(Math.min(at ?? 0, view.state.doc.length));
  return <AnchoredPopover open={at !== null} onOpenChange={open => { if (!open) onClose(); }} closed={() => view.focus()} label="插入图片" className="lk-insert-pop" anchor={anchor} within={view.scrollDOM}>
    {at !== null && <ImageChooser many={count => `插入图组（${count} 张）`} hint="点一张插入，按住 Ctrl 多选成图组；也可以直接粘贴或拖进正文"
      choose={items => {
        const uses = items.map(asUse);
        insertImages(view, imagesMarkdown(uses, uses.length > 1 ? "gallery" : "normal", galleryColumns(uses.length)), caret());
        onClose();
      }}
      upload={files => { view.dispatch({ selection: caret() }); onClose(); uploadAtCaret(view, files); }} />}
  </AnchoredPopover>;
}
