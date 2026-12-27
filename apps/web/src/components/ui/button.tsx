import { cva, type VariantProps } from "class-variance-authority";
import { LoaderCircle } from "lucide-react";
import { Slot } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const styles = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-lg font-semibold whitespace-nowrap transition-[color,background-color,translate,box-shadow] duration-100 disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "border-2 border-ink bg-primary text-on-primary shadow-[3px_3px_0_var(--drop)] hover:-translate-px hover:shadow-[4px_4px_0_var(--drop)] active:translate-[3px] active:shadow-none disabled:shadow-none disabled:hover:translate-0",
        outline: "border-2 border-ink bg-surface hover:bg-raised",
        ghost: "text-muted hover:bg-raised hover:text-foreground",
        danger: "border-2 border-danger/60 text-danger hover:bg-danger/10",
      },
      size: { md: "h-10 px-4 text-sm", sm: "h-8 px-3 text-[13px]", icon: "size-10", "icon-sm": "size-8" },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

type Props = ComponentProps<"button"> & VariantProps<typeof styles> & { asChild?: boolean; busy?: boolean };

export function Button({ className, variant, size, asChild, busy, children, disabled, ...props }: Props) {
  const classes = cn(styles({ variant, size }), className);
  if (asChild) return <Slot.Root className={classes} {...props}>{children}</Slot.Root>;
  return (
    <button type="button" className={classes} disabled={disabled || busy} aria-busy={busy || undefined} {...props}>
      {busy && <LoaderCircle className="animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

/** Bouton réduit à une icône : le libellé reste lu par les lecteurs d'écran et affiché au survol. */
export function IconButton({ label, ...props }: Omit<Props, "aria-label" | "title"> & { label: string }) {
  return <Button variant="ghost" size="icon-sm" aria-label={label} title={label} {...props} />;
}
