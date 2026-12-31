"use client";

import * as RadixPopover from "@radix-ui/react-popover";
import * as RadixMenu from "@radix-ui/react-dropdown-menu";
import { Icon } from "../../icon";

/** A floating panel attached to its trigger: nothing behind dims or locks; Esc and a click outside
 *  close it, and focus returns to the trigger. */
export function Popover({ trigger, children, open, onOpenChange, onCloseAutoFocus, align = "start", side = "bottom", label, className = "" }: {
  trigger: React.ReactElement; children: React.ReactNode; open?: boolean; onOpenChange?: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
  align?: "start" | "center" | "end"; side?: "top" | "bottom" | "left" | "right"; label?: string; className?: string;
}) {
  return <RadixPopover.Root open={open} onOpenChange={onOpenChange}>
    <RadixPopover.Trigger asChild>{trigger}</RadixPopover.Trigger>
    <RadixPopover.Portal>
      <RadixPopover.Content className={`lk-pop ${className}`.trim()} align={align} side={side} sideOffset={6} collisionPadding={12} aria-label={label} onCloseAutoFocus={onCloseAutoFocus}>
        {children}
      </RadixPopover.Content>
    </RadixPopover.Portal>
  </RadixPopover.Root>;
}

/** A popover with no trigger of its own, placed at a point: the caret, or a widget inside the editor.
 *  `anchor` is read whenever the popover is positioned; `within` is an element in the scrolling area,
 *  so the popover follows it when that area scrolls. Closing calls `closed` instead of moving focus. */
export function AnchoredPopover({ anchor, within, open, onOpenChange, closed, children, label, className = "", side = "bottom", align = "start" }: {
  anchor: () => DOMRect; within?: Element | null; open: boolean; onOpenChange: (open: boolean) => void; closed?: () => void;
  children: React.ReactNode; label: string; className?: string; side?: "top" | "bottom"; align?: "start" | "center" | "end";
}) {
  const virtual = { getBoundingClientRect: anchor, contextElement: within ?? undefined };
  return <RadixPopover.Root open={open} onOpenChange={onOpenChange}>
    <RadixPopover.Anchor virtualRef={{ current: virtual }} />
    <RadixPopover.Portal>
      <RadixPopover.Content className={`lk-pop ${className}`.trim()} side={side} align={align} sideOffset={6} collisionPadding={12} aria-label={label}
        onCloseAutoFocus={event => { event.preventDefault(); closed?.(); }}>
        {children}
      </RadixPopover.Content>
    </RadixPopover.Portal>
  </RadixPopover.Root>;
}

export type MenuEntry =
  | { kind?: "item"; label: string; onSelect: () => void; hint?: string; disabled?: boolean; tone?: "danger" }
  | { kind: "link"; label: string; href: string; external?: boolean; hint?: string }
  | { kind: "switch"; label: string; checked: boolean; onChange: (checked: boolean) => void; hint?: string; disabled?: boolean }
  | { kind: "separator" }
  | { kind: "label"; label: string };

/** A menu of actions ("更多", "⋯"): arrow keys move, Enter picks, typing jumps to an item. */
export function Menu({ trigger, items, align = "end", label, onCloseAutoFocus }: {
  trigger: React.ReactElement; items: MenuEntry[]; align?: "start" | "center" | "end"; label?: string;
  /** When the menu closes, focus goes back to the trigger; an item that opens something else (a
   *  popover) prevents that here and opens it instead. */
  onCloseAutoFocus?: (event: Event) => void;
}) {
  return <RadixMenu.Root modal={false}>
    <RadixMenu.Trigger asChild>{trigger}</RadixMenu.Trigger>
    <RadixMenu.Portal>
      <RadixMenu.Content className="lk-menu" align={align} sideOffset={6} collisionPadding={12} aria-label={label} onCloseAutoFocus={onCloseAutoFocus}>
        {items.map((item, index) => {
          if (item.kind === "separator") return <RadixMenu.Separator key={index} className="lk-menu-separator" />;
          if (item.kind === "label") return <RadixMenu.Label key={index} className="lk-menu-label">{item.label}</RadixMenu.Label>;
          if (item.kind === "link") return <RadixMenu.Item key={index} asChild className="lk-menu-item">
            <a href={item.href} {...(item.external && { target: "_blank", rel: "noopener" })}>{item.label}{item.external && <Icon name="external" className="external" />}{item.hint && <span className="lk-menu-hint">{item.hint}</span>}</a>
          </RadixMenu.Item>;
          if (item.kind === "switch") return <RadixMenu.CheckboxItem key={index} className="lk-menu-item lk-menu-switch" checked={item.checked} disabled={item.disabled}
            onCheckedChange={item.onChange} onSelect={event => event.preventDefault()}>
            <span>{item.label}</span>{item.hint && <span className="lk-menu-hint">{item.hint}</span>}
            <span className="lk-menu-switch-control" data-checked={item.checked || undefined} aria-hidden="true" />
          </RadixMenu.CheckboxItem>;
          return <RadixMenu.Item key={index} className="lk-menu-item" disabled={item.disabled} data-tone={item.tone} onSelect={item.onSelect}>
            {item.label}{item.hint && <span className="lk-menu-hint">{item.hint}</span>}
          </RadixMenu.Item>;
        })}
      </RadixMenu.Content>
    </RadixMenu.Portal>
  </RadixMenu.Root>;
}
