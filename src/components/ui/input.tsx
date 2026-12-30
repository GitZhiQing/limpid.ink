import * as React from "react";
import { cn } from "@/lib/utils";

// The visual field lives in globals.css so raw inputs and this wrapper share one language:
// page forms use an editorial underline, dense admin tools override it with a quiet fill.
function Input({ className, ...props }: React.ComponentProps<"input">) {
  return <input data-slot="input" className={cn("w-full min-w-0", className)} {...props} />;
}

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return <textarea data-slot="textarea" className={cn("w-full min-w-0", className)} {...props} />;
}

export { Input, Textarea };
