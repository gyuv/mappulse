import * as React from "react";
import { cn } from "@/lib/utils";

const Textarea = React.forwardRef<HTMLTextAreaElement, React.ComponentProps<"textarea">>(
  ({ className, ...props }, ref) => {
    return (
      <textarea
        className={cn(
          "flex min-h-[60px] w-full rounded-[var(--radius-control)] border border-input bg-[var(--color-paper-3)] px-3 py-2 text-sm shadow-[var(--shadow-control)] transition-colors duration-[var(--dur-micro)] placeholder:text-[var(--color-label-tertiary)] hover:border-[var(--color-ink-rule)] focus-visible:border-[var(--color-accent)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50",
          className
        )}
        ref={ref}
        {...props}
      />
    );
  }
);
Textarea.displayName = "Textarea";

export { Textarea };
