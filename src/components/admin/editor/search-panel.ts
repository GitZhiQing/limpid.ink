import type { EditorView, Panel, ViewUpdate } from "@codemirror/view";
import { runScopeHandlers } from "@codemirror/view";
import { SearchQuery, closeSearchPanel, findNext, findPrevious, getSearchQuery, replaceAll, replaceNext, selectMatches, setSearchQuery } from "@codemirror/search";
import { ChevronDown, ChevronUp, ListChecks, Replace, ReplaceAll, X, type IconNode } from "lucide";

function icon(node: IconNode) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [name, value] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", focusable: "false" })) svg.setAttribute(name, value);
  for (const [tag, attrs] of node) {
    const child = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attrs ?? {})) child.setAttribute(name, String(value));
    svg.append(child);
  }
  return svg;
}

function actionButton(label: string, iconNode: IconNode) {
  const element = document.createElement("button");
  element.type = "button";
  element.className = "lk-search-action";
  element.setAttribute("aria-label", label);
  element.title = label;
  element.append(icon(iconNode));
  return element;
}

function textField(name: string, label: string) {
  const field = document.createElement("textarea");
  field.className = "lk-search-input";
  field.name = name;
  field.rows = 1;
  field.placeholder = label;
  field.setAttribute("aria-label", label);
  field.autocomplete = "off";
  field.spellcheck = false;
  return field;
}

/** A compact, icon-led find/replace card in two rows, with the option toggles inside the find field. */
export function compactSearchPanel(view: EditorView): Panel {
  const panel = document.createElement("div");
  panel.className = "lk-search";

  const findField = document.createElement("div");
  findField.className = "lk-search-field lk-search-find-field";
  const searchField = textField("search", "查找");
  const status = document.createElement("span");
  status.className = "lk-search-status";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const toggles = document.createElement("div");
  toggles.className = "lk-search-toggles";
  toggles.setAttribute("role", "group");
  toggles.setAttribute("aria-label", "查找选项");
  const option = (name: "case" | "word" | "regexp", text: string, label: string) => {
    const element = document.createElement("button");
    element.type = "button";
    element.className = "lk-search-toggle";
    element.dataset.option = name;
    element.textContent = text;
    element.setAttribute("aria-label", label);
    element.title = label;
    element.setAttribute("aria-pressed", "false");
    return element;
  };
  const caseButton = option("case", "Aa", "区分大小写");
  const wordButton = option("word", "ab", "整词");
  const regexpButton = option("regexp", ".*", "正则");
  toggles.append(caseButton, wordButton, regexpButton);
  findField.append(searchField, status, toggles);

  const findActions = document.createElement("div");
  findActions.className = "lk-search-actions lk-search-find-actions";
  const previousButton = actionButton("上一个", ChevronUp);
  const nextButton = actionButton("下一个", ChevronDown);
  const selectButton = actionButton("全部选中", ListChecks);
  const closeButton = actionButton("关闭查找", X);
  findActions.append(previousButton, nextButton, selectButton, closeButton);

  const findRow = document.createElement("div");
  findRow.className = "lk-search-row";
  findRow.append(findField, findActions);

  const replaceField = document.createElement("div");
  replaceField.className = "lk-search-field lk-search-replace-field";
  const replaceInput = textField("replace", "替换为");
  replaceField.append(replaceInput);

  const replaceActions = document.createElement("div");
  replaceActions.className = "lk-search-actions lk-search-replace-actions";
  const replaceButton = actionButton("替换", Replace);
  const replaceAllButton = actionButton("全部替换", ReplaceAll);
  replaceActions.append(replaceButton, replaceAllButton);

  const replaceRow = document.createElement("div");
  replaceRow.className = "lk-search-row";
  replaceRow.hidden = view.state.readOnly;
  replaceRow.append(replaceField, replaceActions);
  panel.append(findRow, replaceRow);

  let query = getSearchQuery(view.state);

  const sync = (next: SearchQuery) => {
    query = next;
    if (searchField.value !== next.search) searchField.value = next.search;
    if (replaceInput.value !== next.replace) replaceInput.value = next.replace;
    caseButton.setAttribute("aria-pressed", String(next.caseSensitive));
    wordButton.setAttribute("aria-pressed", String(next.wholeWord));
    regexpButton.setAttribute("aria-pressed", String(next.regexp));
    updateStatus();
  };

  const updateStatus = () => {
    let text = "";
    if (query.search) {
      if (!query.valid) text = "无效";
      else text = query.getCursor(view.state).next().done ? "无结果" : "";
    }
    status.textContent = text;
  };

  const commit = () => {
    const next = new SearchQuery({
      search: searchField.value,
      replace: replaceInput.value,
      caseSensitive: caseButton.getAttribute("aria-pressed") === "true",
      wholeWord: wordButton.getAttribute("aria-pressed") === "true",
      regexp: regexpButton.getAttribute("aria-pressed") === "true"
    });
    if (next.eq(query)) return;
    query = next;
    view.dispatch({ effects: setSearchQuery.of(next) });
    updateStatus();
  };

  searchField.addEventListener("input", commit);
  replaceInput.addEventListener("input", commit);
  for (const toggle of [caseButton, wordButton, regexpButton]) toggle.addEventListener("click", () => {
    toggle.setAttribute("aria-pressed", String(toggle.getAttribute("aria-pressed") !== "true"));
    commit();
  });
  previousButton.addEventListener("click", () => findPrevious(view));
  nextButton.addEventListener("click", () => findNext(view));
  selectButton.addEventListener("click", () => selectMatches(view));
  replaceButton.addEventListener("click", () => replaceNext(view));
  replaceAllButton.addEventListener("click", () => replaceAll(view));
  closeButton.addEventListener("click", () => closeSearchPanel(view));
  panel.addEventListener("keydown", event => {
    if (runScopeHandlers(view, event, "search-panel")) { event.preventDefault(); return; }
    if (event.key !== "Enter") return;
    if (event.target === searchField) { event.preventDefault(); (event.shiftKey ? findPrevious : findNext)(view); }
    else if (event.target === replaceInput) { event.preventDefault(); replaceNext(view); }
  });

  return {
    dom: panel,
    top: true,
    mount() { sync(getSearchQuery(view.state)); searchField.focus(); searchField.select(); },
    update(update: ViewUpdate) {
      replaceRow.hidden = update.state.readOnly;
      for (const transaction of update.transactions) for (const effect of transaction.effects) if (effect.is(setSearchQuery) && !effect.value.eq(query)) sync(effect.value);
      if (update.docChanged) updateStatus();
    }
  };
}
