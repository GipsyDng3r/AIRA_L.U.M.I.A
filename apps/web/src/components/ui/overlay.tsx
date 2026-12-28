import { X } from "lucide-react";
import { AlertDialog, Dialog as RadixDialog, DropdownMenu, Popover as RadixPopover } from "radix-ui";
import { useState, type ComponentProps, type ReactNode } from "react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { toastError } from "@/stores/ui";
import { Button, IconButton } from "./button";

const backdrop = "fixed inset-0 z-40 bg-black/50 backdrop-blur-sm animate-in";
const panel =
  "fixed z-50 flex max-h-[88dvh] w-full flex-col border-border bg-solid shadow-2xl animate-in focus:outline-none inset-x-0 bottom-0 rounded-t-2xl border-t safe-bottom sm:inset-auto sm:top-1/2 sm:left-1/2 sm:max-w-lg sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl sm:border";

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  wide?: boolean;
  children: ReactNode;
  footer?: ReactNode;
}
export function Dialog({ open, onOpenChange, title, description, wide, children, footer }: DialogProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className={backdrop} />
        <RadixDialog.Content className={cn(panel, wide && "sm:max-w-3xl")} {...(!description && { "aria-describedby": undefined })}>
          <header className="flex items-start justify-between gap-4 px-5 pt-5 pb-3">
            <div className="min-w-0">
              <RadixDialog.Title className="font-display text-lg break-words">{title}</RadixDialog.Title>
              {description && <RadixDialog.Description className="mt-1 text-sm text-muted">{description}</RadixDialog.Description>}
            </div>
            <RadixDialog.Close asChild>
              <IconButton label={t("Fermer")}><X /></IconButton>
            </RadixDialog.Close>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">{children}</div>
          {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-border px-5 py-3">{footer}</footer>}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

interface ConfirmProps {
  title: string;
  description: string;
  action: string;
  onConfirm: () => Promise<unknown> | unknown;
  children: ReactNode;
}
/** Confirmation d'une action irréversible. `children` est le bouton qui l'ouvre. */
export function Confirm({ title, description, action, onConfirm, children }: ConfirmProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      await onConfirm();
      setOpen(false);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <AlertDialog.Root open={open} onOpenChange={setOpen}>
      <AlertDialog.Trigger asChild>{children}</AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className={backdrop} />
        <AlertDialog.Content className={cn(panel, "p-5 pb-[max(1.25rem,var(--safe-bottom))] sm:max-w-md")}>
          <AlertDialog.Title className="font-display text-lg">{title}</AlertDialog.Title>
          <AlertDialog.Description className="mt-2 text-sm text-muted">{description}</AlertDialog.Description>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialog.Cancel asChild><Button variant="outline">{t("Annuler")}</Button></AlertDialog.Cancel>
            <Button variant="danger" busy={busy} onClick={() => void run()}>{action}</Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

const floating = "z-50 glass rounded-xl p-1.5 animate-in";

export function Menu({ trigger, children, align = "end" }: { trigger: ReactNode; children: ReactNode; align?: "start" | "end" }) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align={align} sideOffset={6} collisionPadding={8} className={cn(floating, "min-w-48")}>
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
export const MenuItem = ({ className, danger, ...props }: ComponentProps<typeof DropdownMenu.Item> & { danger?: boolean }) => (
  <DropdownMenu.Item
    className={cn(
      "flex min-h-9 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-sm outline-none data-[disabled]:opacity-45 data-[highlighted]:bg-raised [&_svg]:size-4 [&_svg]:text-muted",
      danger && "text-danger [&_svg]:text-danger",
      className,
    )}
    {...props}
  />
);

/** Marge autour d'un panneau flottant, barre d'état et barre de navigation du téléphone comprises. */
function safePadding() {
  const style = getComputedStyle(document.documentElement);
  const inset = (side: "top" | "bottom") => parseFloat(style.getPropertyValue(`scroll-padding-${side}`)) || 0;
  return { top: 8 + inset("top"), bottom: 8 + inset("bottom"), left: 8, right: 8 };
}

/** Monté seulement à l'ouverture : les marges sont donc mesurées au bon moment. */
const FloatingPanel = ({ className, children }: { className?: string; children: ReactNode }) => (
  <RadixPopover.Content
    align="start"
    sideOffset={8}
    collisionPadding={safePadding()}
    className={cn(floating, "max-h-[min(70dvh,var(--radix-popover-content-available-height))] w-[min(22rem,calc(100vw-1rem))] overflow-y-auto", className)}
  >
    {children}
  </RadixPopover.Content>
);

export function Popover({ trigger, children, className, open, onOpenChange }: { trigger: ReactNode; children: ReactNode; className?: string; open?: boolean; onOpenChange?: (o: boolean) => void }) {
  return (
    <RadixPopover.Root open={open} onOpenChange={onOpenChange}>
      <RadixPopover.Trigger asChild>{trigger}</RadixPopover.Trigger>
      <RadixPopover.Portal>
        <FloatingPanel className={className}>{children}</FloatingPanel>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  );
}
