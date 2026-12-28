import { cva, type VariantProps } from "class-variance-authority";
import { LoaderCircle } from "lucide-react";
import { Slot } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const styles = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-full font-medium whitespace-nowrap transition-[color,background-color,scale,box-shadow,filter] duration-150 active:scale-[0.97] disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "fill shadow-[var(--glow)] hover:brightness-110 disabled:shadow-none disabled:hover:brightness-100",
        outline: "border border-border bg-surface hover:bg-raised",
        ghost: "text-muted hover:bg-raised hover:text-foreground",
        danger: "bg-danger/12 text-danger hover:bg-danger/20",
      },
      size: { md: "h-11 px-5 text-sm", sm: "h-9 px-4 text-[13px]", icon: "size-11", "icon-sm": "size-9" },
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
