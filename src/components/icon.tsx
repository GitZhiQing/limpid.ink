/* The few line icons the interface uses in place of arrow characters (← → › ↗): a character's look
   depends on whatever font happens to have it, and it takes part in the text's underline. An icon is
   drawn the same everywhere, sized to the text (1em) and coloured by it (currentColor), and is never
   underlined. Always decorative: the words next to it, or the control's label, say what it does. */

const paths = {
  // Back to where you came from, and the previous page or picture.
  back: "M15 18l-6-6 6-6",
  previous: "M15 18l-6-6 6-6",
  // The next page or picture, and opening something in place (a pane, a row's details).
  next: "M9 18l6-6-6-6",
  open: "M9 18l6-6-6-6",
  // Opens in a new tab.
  external: "M7 17 17 7M9 7h8v8"
} as const;

export type IconName = keyof typeof paths;

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return <svg className={className ? `icon ${className}` : "icon"} viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={paths[name]} /></svg>;
}
