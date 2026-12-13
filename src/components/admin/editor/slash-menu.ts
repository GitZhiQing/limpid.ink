"use client";

import { autocompletion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import { slashMatches } from "@/lib/editor-blocks";
import { insertBlock } from "./markdown-commands";
import { inCode } from "./styled-source";

/* `/` at the start of a line opens a menu of blocks (plan 5.3). Chinese input methods type the slash
   key as “、” (or a full-width “／”), so those open it too. What follows narrows the list: the name,
   pinyin initials (`tp` 图片) or an English word. */

export type OpenImages = (view: EditorView, from: number, to: number) => void;
const TRIGGER = /^(\s*)[/、／]([^\s/、／]{0,16})$/;

export function slashMenu(openImages: OpenImages) {
  function source(context: CompletionContext): CompletionResult | null {
    const line = context.state.doc.lineAt(context.pos);
    const match = TRIGGER.exec(context.state.sliceDoc(line.from, context.pos));
    if (!match || inCode(context.state, context.pos)) return null;
    const items = slashMatches(match[2]);
    if (!items.length) return null;
    return {
      from: line.from + match[1].length, to: context.pos, filter: false,
      options: items.map((item, index) => ({
        label: item.label, detail: item.hint, boost: -index,
        apply: (view: EditorView, _completion: unknown, from: number, to: number) => {
          if (item.kind === "image") openImages(view, from, to);
          else insertBlock(view, item.kind, from, to);
        }
      }))
    };
  }
  return autocompletion({
    // The menu opens only after a slash at the start of a line, so Enter right after typing means
    // “this one”: no grace period in which Enter would still start a new line.
    override: [source], icons: false, activateOnTyping: true, activateOnTypingDelay: 50, interactionDelay: 0, closeOnBlur: true, defaultKeymap: true,
    tooltipClass: () => "cm-slash-menu", optionClass: () => "cm-slash-option", aboveCursor: false
  });
}
