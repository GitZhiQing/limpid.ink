/* Interface icons come from Lucide (ISC). This module keeps the small name-based API the app already
   uses, so every icon is an official Lucide component rather than a hand-drawn SVG. The CSS `.icon`
   contract still controls size, colour and stroke weight. */
import {
  AlignCenter, AlignRight, AlignLeft, ArrowUp, ArrowUpRight, BookOpen, CalendarDays, ChartColumn, Check, ChevronDown, ChevronLeft, ChevronRight,
  CircleAlert, Clock, Ellipsis, FileText, Folder, GripVertical, Image, ListFilter, Maximize, Maximize2, Menu, MessageSquare,
  Monitor, Moon, Pencil, Pin, Plus, PanelLeft, Search, Settings, SlidersHorizontal, StickyNote, Sun, Tags, Trash2,
  User, X, ZoomIn, ZoomOut, type LucideIcon
} from "lucide-react";

const icons = {
  data: ChartColumn,
  posts: FileText,
  bookOpen: BookOpen,
  comments: MessageSquare,
  moments: StickyNote,
  media: Image,
  categories: Folder,
  tags: Tags,
  account: User,
  trash: Trash2,
  settings: Settings,
  search: Search,
  sidebar: PanelLeft,
  focus: Maximize,
  check: Check,
  clock: Clock,
  warning: CircleAlert,
  more: Ellipsis,
  filter: ListFilter,
  alignLeft: AlignLeft,
  alignCenter: AlignCenter,
  alignRight: AlignRight,
  plus: Plus,
  calendar: CalendarDays,
  properties: SlidersHorizontal,
  pin: Pin,
  pencil: Pencil,
  back: ChevronLeft,
  previous: ChevronLeft,
  next: ChevronRight,
  open: ChevronRight,
  chevronDown: ChevronDown,
  menu: Menu,
  external: ArrowUpRight,
  arrowUp: ArrowUp,
  sun: Sun,
  moon: Moon,
  monitor: Monitor,
  zoomIn: ZoomIn,
  zoomOut: ZoomOut,
  fit: Maximize2,
  close: X,
  drag: GripVertical
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof icons;

export function Icon({ name, className }: { name: IconName; className?: string }) {
  const Component = icons[name];
  return <Component className={className ? `icon ${className}` : "icon"} strokeWidth={1.75} aria-hidden="true" focusable="false" />;
}
