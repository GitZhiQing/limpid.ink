"use client";

import { StateEffect, StateField, type EditorState, type SelectionRange } from "@codemirror/state";
import { EditorView, showTooltip, type Tooltip } from "@codemirror/view";
import { format, type InlineFormat } from "./markdown-commands";

/* Selecting text brings up a small bar above it: 粗体、斜体、链接、行内代码. The shortcuts
   (Ctrl/⌘ B, I, K, E) do the same without it. While the mouse is still selecting, the bar waits. */

const reveal = StateEffect.define<boolean>();
const tools: { kind: InlineFormat; label: string; text: string; keys: string }[] = [
  { kind: "bold", label: "加粗", text: "B", keys: "B" },
  { kind: "italic", label: "斜体", text: "I", keys: "I" },
  { kind: "strike", label: "删除线", text: "S", keys: "Shift S" },
  { kind: "link", label: "链接", text: "链接", keys: "K" },
  { kind: "code", label: "行内代码", text: "代码", keys: "E" }
];
const mac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

function bar(range: SelectionRange): Tooltip {
  return {
    pos: range.from, above: true, strictSide: false, arrow: false,
    create(view) {
      const dom = document.createElement("div");
      dom.className = "cm-format-bar";
      dom.setAttribute("role", "toolbar");
      dom.setAttribute("aria-label", "文字格式");
      for (const tool of tools) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = `cm-format-${tool.kind}`;
        button.textContent = tool.text;
        button.setAttribute("aria-label", tool.label);
        button.title = `${tool.label} · ${mac() ? "⌘" : "Ctrl "}${tool.keys}`;
        // Keep the selection: the editor never loses focus to the bar.
        button.addEventListener("mousedown", event => event.preventDefault());
        button.addEventListener("click", () => format(view, tool.kind));
        dom.append(button);
      }
      return { dom };
    }
  };
}

const visible = (state: EditorState) => !state.selection.main.empty && state.selection.ranges.length === 1 && !state.readOnly;

const formatBar = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, transaction) {
    const state = transaction.state;
    if (!visible(state)) return null;
    for (const effect of transaction.effects) if (effect.is(reveal)) return effect.value ? bar(state.selection.main) : null;
    // Dragging out a selection: wait for the mouse to come up.
    if (transaction.isUserEvent("select.pointer")) return null;
    if (transaction.selection && (transaction.isUserEvent("select") || value)) return bar(state.selection.main);
    if (transaction.docChanged && value) return bar(state.selection.main);
    return value;
  },
  provide: field => showTooltip.from(field)
});

export const selectionToolbar = [
  formatBar,
  EditorView.domEventHandlers({
    mousedown(event, view) {
      if (event.button !== 0) return false;
      const document = view.dom.ownerDocument;
      const up = () => {
        document.removeEventListener("mouseup", up, true);
        // After CodeMirror has applied the final selection of the drag.
        window.setTimeout(() => { if (!view.composing && visible(view.state)) view.dispatch({ effects: reveal.of(true) }); });
      };
      document.addEventListener("mouseup", up, true);
      return false;
    },
    keydown(event, view) {
      if (event.key === "Escape" && view.state.field(formatBar)) { view.dispatch({ effects: reveal.of(false) }); return true; }
      return false;
    }
  })
];
