import { pinyin } from "pinyin-pro";

/** Addresses: lowercase letters and digits joined by single hyphens (the same rule as slugSchema). */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** A suggested address keeps at most this many syllables (a Latin word or a number counts as one)
 *  and characters. Typed addresses may be longer, up to slugSchema's 100. */
export const SLUG_LIMIT = { syllables: 10, chars: 48 } as const;

// Function words that carry no meaning in an address. Content words are never dropped.
const STOP_WORDS = new Set(("的 了 着 地 得 之 与 和 及 或 并 在 是 把 被 将 对 从 向 给 让 用 以 为 于 而 且 也 都 就 还 又 很 再 " +
  "我 我们 你 你们 他 她 它 自己 这 那 这个 那个 这些 那些 这样 那样 这次 一个 一些 一点 一种 一下 一次 " +
  "关于 有关 如何 怎么 怎样 为什么 什么 吗 呢 吧 啊 呀 嘛 么 终于 已经 可以 能够 真的 其实 一直 之后 以后 时候").split(" "));
// Main title and subtitle: a colon, a vertical bar, or a dash with room around it.
const SUBTITLE = /\s*(?:[:：|｜]|——|—|--|\s-\s)\s*/;
const TOKENS = /(\p{Script=Han}+)|([A-Za-z0-9][A-Za-z0-9.+#]*)/gu;
const segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter("zh", { granularity: "word" }) : null;

type Unit = { word: string; parts: string[]; stop: boolean; latin: boolean };

const latinPart = (word: string) => word.toLowerCase().replace(/\+/g, "p").replace(/#/g, "sharp").replace(/[^a-z0-9]/g, "");
const hyphenate = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** Words in reading order. A run of Chinese is read as a whole so polyphones follow their context
 *  (银行 is yin-hang, 长大了 ends in le), then split into words with the runtime's dictionary,
 *  one character at a time where there is none. */
function units(text: string): Unit[] {
  const result: Unit[] = [];
  for (const match of text.normalize("NFKC").matchAll(TOKENS)) {
    if (match[2]) {
      const part = latinPart(match[2]);
      if (part) result.push({ word: match[2], parts: [part], stop: false, latin: true });
      continue;
    }
    const run = match[1];
    const sounds = pinyin(run, { toneType: "none", type: "array", v: true }).map(item => item.toLowerCase().replace(/[^a-z]/g, ""));
    const pieces = segmenter ? Array.from(segmenter.segment(run), item => item.segment) : Array.from(run);
    let at = 0;
    for (const piece of pieces) {
      const length = Array.from(piece).length;
      const parts = sounds.slice(at, at + length).filter(Boolean);
      at += length;
      if (parts.length) result.push({ word: piece, parts, stop: STOP_WORDS.has(piece), latin: false });
    }
  }
  return result;
}

function fit(list: Unit[]) {
  const kept: Unit[] = [];
  let syllables = 0, length = 0;
  for (const unit of list) {
    const size = unit.parts.join("-").length + (kept.length ? 1 : 0);
    if (kept.length && (syllables + unit.parts.length > SLUG_LIMIT.syllables || length + size > SLUG_LIMIT.chars)) break;
    kept.push(unit); syllables += unit.parts.length; length += size;
  }
  const slug = hyphenate(kept.flatMap(unit => unit.parts).join("-")).slice(0, SLUG_LIMIT.chars).replace(/-+$/, "");
  return { slug, kept, cut: kept.length < list.length };
}

export type SlugSuggestion = {
  slug: string;
  /** Only the part before a colon or dash was used; this is what was left out. */
  subtitle: string | null;
  /** Function words left out. */
  dropped: string[];
  /** The word after which the address was cut to stay short, when it was. */
  cutAfter: string | null;
};

/** The suggested address for a title: the main title only, function words left out, at most 10
 *  syllables and 48 characters, cut between words. Keeps the function words when too little would
 *  be left without them. Empty when the title has no letters, digits or Chinese. */
export function suggestSlug(title: string): SlugSuggestion {
  const trimmed = title.trim();
  const [main, ...rest] = trimmed.split(SUBTITLE);
  const useMain = rest.length > 0 && units(main).length >= 2;
  const all = units(useMain ? main : trimmed);
  const content = all.filter(unit => !unit.stop);
  const chosen = content.length >= 2 || content.length === all.length ? content : all;
  const result = fit(chosen);
  return {
    slug: result.slug,
    subtitle: useMain ? rest.join(" ").trim() || null : null,
    dropped: [...new Set(all.filter(unit => !chosen.includes(unit)).map(unit => unit.word))],
    cutAfter: result.cut ? result.kept.at(-1)?.word ?? null : null
  };
}
export function slugFromTitle(title: string) { return suggestSlug(title).slug; }
/** The same limits with the function words kept. */
export function slugKeepingAll(title: string) { return fit(units(title.trim())).slug; }
/** Only the Latin words and numbers, when there are at least three letters or digits of them. */
export function slugLatinOnly(title: string) {
  const slug = hyphenate(units(title).filter(unit => unit.latin).map(unit => unit.parts[0]).join("-"));
  return slug.replace(/-/g, "").length >= 3 ? slug.slice(0, SLUG_LIMIT.chars).replace(/-+$/, "") : "";
}
/** What a typed address becomes: full-width folded, lowercase, anything else to single hyphens. */
export function normalizeSlug(value: string, maximum = 100) {
  return hyphenate(value.normalize("NFKC")).slice(0, maximum).replace(/-+$/, "");
}
/** `slug`, or `slug-2`, `slug-3`… whichever is free. */
export function uniqueSlug(slug: string, taken: (candidate: string) => boolean) {
  if (!slug || !taken(slug)) return slug;
  for (let n = 2; ; n++) {
    const candidate = `${slug.slice(0, 100 - String(n).length - 1).replace(/-+$/, "")}-${n}`;
    if (!taken(candidate)) return candidate;
  }
}
/** Two names that are "really the same": case, full and half width, spaces and - _ . · do not count.
 *  Markdown, markdown and Mark-down share one key. */
export function sameKey(name: string) {
  return name.normalize("NFKC").toLowerCase().replace(/[\s\-_.·]/g, "");
}
