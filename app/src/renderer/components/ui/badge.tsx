import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "@/lib/utils";

const badgeVariants = cva("inline-flex items-center border-2 px-1.5 py-px text-xs font-medium", {
  variants: {
    variant: {
      /** live: running, scanning */
      default: "border-primary bg-primary text-primary-foreground",
      secondary: "border-border bg-secondary text-secondary-foreground",
      destructive: "border-destructive bg-transparent text-destructive",
      /** done: an ink plate */
      success: "border-foreground bg-foreground text-background",
      /** needs attention: amber under ink text, like a late departure */
      warning: "border-foreground bg-amber text-foreground",
      outline: "border-foreground text-foreground",
    },
  },
  defaultVariants: {
    variant: "default",
  },
});

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
