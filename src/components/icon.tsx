/* The few line icons the interface uses in place of arrow characters (← → › ↗): a character's look
   depends on whatever font happens to have it, and it takes part in the text's underline. An icon is
   drawn the same everywhere, sized to the text (1em) and coloured by it (currentColor), and is never
   underlined. Always decorative: the words next to it, or the control's label, say what it does. */

const paths = {
  data: "M4 20V10h3v10z M10.5 20V4h3v16z M17 20v-7h3v7z",
  posts: "M5 3h10l4 4v14H5z M14 3v5h5 M9 12h6 M9 16h4",
  comments: "M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9l-5 4v-4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z M8 9h8 M8 13h5",
  moments: "M5 3h14a2 2 0 0 1 2 2v9l-7 7H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z M21 14h-7v7 M8 8h8 M8 12h4",
  media: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z M3 17l5-5 4 4 4-5 5 5 M15 7.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0",
  categories: "M3 6V5a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z M3 10h18",
  tags: "M3 3h9l9 9a1.3 1.3 0 0 1 0 2l-7 7a1.4 1.4 0 0 1-2 0l-9-9Z M9.5 8A1.5 1.5 0 1 1 6.5 8a1.5 1.5 0 1 1 3 0",
  account: "M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M4.5 21a7.5 7 0 0 1 15 0",
  trash: "M3 6h18 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7",
  settings: "M10 2h4l.8 2.5 2.1.9 2.3-1.1 2 3.5-2 1.8v4.8l2 1.8-2 3.5-2.3-1.1-2.1.9L14 22h-4l-.8-2.5-2.1-.9-2.3 1.1-2-3.5 2-1.8V9.6l-2-1.8 2-3.5 2.3 1.1 2.1-.9Z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6",
  sidebar: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2 M9 4v16",
  focus: "M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6",
  check: "m4.5 12 5 5 10-10",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2",
  warning: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7.5v5M12 16v.1",
  more: "M5 12h.1M12 12h.1M19 12h.1",
  filter: "M3 6h18M6 12h12M9 18h6",
  alignLeft: "M3 5h18M3 10h11M3 15h18M3 20h11",
  alignCenter: "M3 5h18M6 10h12M3 15h18M6 20h12",
  alignRight: "M3 5h18M10 10h11M3 15h18M10 20h11",
  plus: "M5 12h14M12 5v14",
  calendar: "M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7.5 3v4M16.5 3v4M3 10h18M8 14h2M14 14h2M8 17h2",
  properties: "M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0",
  pin: "M8 3h8M9 3v6l-4 5v1h14v-1l-4-5V3M12 15v6",
  pencil: "m4 16 12-12a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L8 20l-5 1zM14 6l4 4",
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
