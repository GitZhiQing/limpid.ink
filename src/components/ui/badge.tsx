import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva("inline-flex items-center gap-1.5 whitespace-nowrap text-xs leading-5", {
  variants: {
    variant: {
      neutral: "text-muted-foreground",
      success: "text-success",
      warning: "text-warning",
      danger: "text-danger",
      accent: "text-accent"
    }
  },
  defaultVariants: { variant: "neutral" }
});

function Badge({ className, variant, ...props }: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
