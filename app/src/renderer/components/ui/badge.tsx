import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "@/lib/utils";

// Apple tags: a colour wash with darkened text, never a solid plate.
const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full border-0 px-2 py-0.5 text-xs font-medium",
  {
    variants: {
      variant: {
        /** live: running, scanning */
        default: "bg-[var(--tint-accent)] text-[var(--text-accent)]",
        secondary: "bg-[var(--color-fill-3)] text-[var(--color-muted)]",
        destructive: "bg-[var(--tint-error)] text-[var(--text-error)]",
        /** done */
        success: "bg-[var(--tint-success)] text-[var(--text-success)]",
        /** needs attention */
        warning: "bg-[var(--tint-warning)] text-[var(--text-warning)]",
        outline: "bg-[var(--color-fill-1)] text-[var(--color-muted)]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
