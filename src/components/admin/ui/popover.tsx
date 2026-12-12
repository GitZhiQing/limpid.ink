"use client";

import * as RadixPopover from "@radix-ui/react-popover";
import * as RadixMenu from "@radix-ui/react-dropdown-menu";

/** A floating panel attached to its trigger: nothing behind dims or locks; Esc and a click outside
 *  close it, and focus returns to the trigger. */
export function Popover({ trigger, children, open, onOpenChange, align = "start", side = "bottom", label, className = "" }: {
  trigger: React.ReactElement; children: React.ReactNode; open?: boolean; onOpenChange?: (open: boolean) => void;
  align?: "start" | "center" | "end"; side?: "top" | "bottom" | "left" | "right"; label?: string; className?: string;
}) {
  return <RadixPopover.Root open={open} onOpenChange={onOpenChange}>
    <RadixPopover.Trigger asChild>{trigger}</RadixPopover.Trigger>
    <RadixPopover.Portal>
      <RadixPopover.Content className={`lk-pop ${className}`.trim()} align={align} side={side} sideOffset={6} collisionPadding={12} aria-label={label}>
        {children}
      </RadixPopover.Content>
    </RadixPopover.Portal>
  </RadixPopover.Root>;
}
export const PopoverClose = RadixPopover.Close;

export type MenuEntry =
  | { kind?: "item"; label: string; onSelect: () => void; hint?: string; disabled?: boolean; tone?: "danger" }
  | { kind: "link"; label: string; href: string; external?: boolean; hint?: string }
  | { kind: "separator" }
  | { kind: "label"; label: string };

/** A menu of actions ("更多", "⋯"): arrow keys move, Enter picks, typing jumps to an item. */
export function Menu({ trigger, items, align = "end", label }: { trigger: React.ReactElement; items: MenuEntry[]; align?: "start" | "center" | "end"; label?: string }) {
  return <RadixMenu.Root modal={false}>
    <RadixMenu.Trigger asChild>{trigger}</RadixMenu.Trigger>
    <RadixMenu.Portal>
      <RadixMenu.Content className="lk-menu" align={align} sideOffset={6} collisionPadding={12} aria-label={label}>
        {items.map((item, index) => {
          if (item.kind === "separator") return <RadixMenu.Separator key={index} className="lk-menu-separator" />;
          if (item.kind === "label") return <RadixMenu.Label key={index} className="lk-menu-label">{item.label}</RadixMenu.Label>;
          if (item.kind === "link") return <RadixMenu.Item key={index} asChild className="lk-menu-item">
            <a href={item.href} {...(item.external && { target: "_blank", rel: "noopener" })}>{item.label}{item.external && <span aria-hidden="true"> ↗</span>}{item.hint && <span className="lk-menu-hint">{item.hint}</span>}</a>
          </RadixMenu.Item>;
          return <RadixMenu.Item key={index} className="lk-menu-item" disabled={item.disabled} data-tone={item.tone} onSelect={item.onSelect}>
            {item.label}{item.hint && <span className="lk-menu-hint">{item.hint}</span>}
          </RadixMenu.Item>;
        })}
      </RadixMenu.Content>
    </RadixMenu.Portal>
  </RadixMenu.Root>;
}
