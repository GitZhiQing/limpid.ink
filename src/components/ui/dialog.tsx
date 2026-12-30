"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { cn } from "@/lib/utils";

const Dialog = DialogPrimitive.Root;
const DialogTrigger = DialogPrimitive.Trigger;
const DialogClose = DialogPrimitive.Close;
const DialogTitle = DialogPrimitive.Title;
const DialogDescription = DialogPrimitive.Description;

const DialogOverlay = React.forwardRef<React.ComponentRef<typeof DialogPrimitive.Overlay>, React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>>(
  ({ className, ...props }, ref) => <DialogPrimitive.Overlay ref={ref} className={cn("dialog-overlay", className)} {...props} />
);
DialogOverlay.displayName = "DialogOverlay";

type DialogContentProps = React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
  variant?: "dialog" | "confirm" | "merge";
  overlayClassName?: string;
};

// Dialogs share one Portal/Overlay/Content shell. Variants only pick the layout class the admin already
// uses (plain dialog, confirmation, wide merge); focus, scroll lock and Esc stay with Radix.
const DialogContent = React.forwardRef<React.ComponentRef<typeof DialogPrimitive.Content>, DialogContentProps>(
  ({ className, variant = "dialog", overlayClassName, children, ...props }, ref) => (
    <DialogPrimitive.Portal>
      <DialogOverlay className={overlayClassName} />
      <DialogPrimitive.Content ref={ref} className={cn(variant === "confirm" ? "confirm-dialog" : variant === "merge" ? "merge-dialog" : "lk-dialog", className)} {...props}>
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
);
DialogContent.displayName = "DialogContent";

// Short aliases keep the Radix namespace style (`Dialog.Root`, `Dialog.Close`) used by the admin.
const Root = Dialog;
const Trigger = DialogTrigger;
const Close = DialogClose;
const Title = DialogTitle;
const Description = DialogDescription;
const Portal = DialogPrimitive.Portal;
const Overlay = DialogOverlay;
const Content = DialogContent;

export { Dialog, DialogTrigger, DialogClose, DialogTitle, DialogDescription, DialogOverlay, DialogContent, Root, Trigger, Close, Title, Description, Portal, Overlay, Content };
