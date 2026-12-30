import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-control)] border border-transparent font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:border-transparent disabled:bg-surface-muted disabled:text-placeholder",
  {
    variants: {
      variant: {
        primary: "bg-primary text-primary-foreground hover:bg-primary-hover",
        secondary: "border-border-strong bg-background text-foreground hover:border-accent hover:text-accent",
        ghost: "text-secondary-foreground hover:bg-surface-muted hover:text-foreground",
        danger: "bg-danger-solid text-danger-foreground hover:bg-danger-solid-hover",
        link: "text-accent hover:text-accent-hover hover:underline"
      },
      size: {
        default: "h-[var(--control-md)] px-3.5 text-sm",
        sm: "h-[var(--control-sm)] px-2.5 text-xs",
        icon: "size-[var(--control-md)]",
        "icon-sm": "size-[var(--control-sm)]"
      }
    },
    defaultVariants: { variant: "secondary", size: "default" }
  }
);

function Button({ className, variant, size, asChild = false, ...props }: React.ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "button";
  return <Comp data-slot="button" className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}

export { Button, buttonVariants };
