import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  // Apple controls: 8px radius, medium weight, a 15px glyph aligned to the
  // label, and depth from a shadow rather than an outline.
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-control)] border-0 text-sm font-medium transition-[background-color,color,filter,opacity] duration-[var(--dur-micro)] disabled:pointer-events-none disabled:opacity-40 [&_svg]:pointer-events-none [&_svg]:size-[15px] [&_svg]:shrink-0 cursor-pointer",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-[var(--shadow-control)] hover:brightness-[0.93] active:brightness-[0.86]",
        destructive:
          "bg-destructive text-destructive-foreground shadow-[var(--shadow-control)] hover:brightness-[0.93] active:brightness-[0.86]",
        outline:
          "border border-[var(--color-rule)] bg-[var(--color-paper-3)] text-foreground hover:bg-[var(--color-fill-1)] active:bg-[var(--color-fill-2)]",
        secondary:
          "bg-[var(--color-fill-3)] text-foreground hover:bg-[var(--color-fill-hover)] active:bg-[var(--color-fill-3)]",
        ghost: "text-muted-foreground hover:bg-[var(--color-fill-2)] hover:text-foreground",
        link: "text-[var(--text-accent)] underline underline-offset-[3px] hover:brightness-[0.75]",
      },
      size: {
        default: "h-9 px-3.5",
        sm: "h-7 px-2.5 text-[13px]",
        lg: "h-10 px-5",
        icon: "h-8 w-8",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />
    );
  }
);
Button.displayName = "Button";

export { Button, buttonVariants };
