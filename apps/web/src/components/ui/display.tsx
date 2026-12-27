import { CircleAlert, CircleCheck, Info, LoaderCircle, TriangleAlert, X } from "lucide-react";
import { Tabs as RadixTabs } from "radix-ui";
import type { ComponentProps, ReactNode } from "react";
import { Bust, type Mood } from "@/components/Oria";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { useUi } from "@/stores/ui";
import { Button, IconButton } from "./button";

export type Tone = "neutral" | "primary" | "good" | "warn" | "danger";
const tones: Record<Tone, string> = {
  neutral: "border-border text-muted",
  primary: "border-primary/35 bg-primary-soft text-primary",
  good: "border-good/35 text-good",
  warn: "border-warn/40 text-warn",
  danger: "border-danger/40 text-danger",
};

export const Badge = ({ tone = "neutral", className, ...props }: ComponentProps<"span"> & { tone?: Tone }) => (
  <span
    className={cn("inline-flex max-w-full items-center gap-1 rounded-md border-[1.5px] px-1.5 py-0.5 text-xs font-semibold [&_svg]:size-3 [&_svg]:shrink-0", tones[tone], className)}
    {...props}
  />
);

export const Card = ({ className, ...props }: ComponentProps<"section">) => (
  <section className={cn("panel rounded-xl p-4 sm:p-5", className)} {...props} />
);

export function Section({ title, description, action, children }: { title: string; description?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <h2 className="font-display text-[17px]">{title}</h2>
          {description && <p className="mt-1 max-w-prose text-sm text-muted">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </Card>
  );
}

const noticeIcon = { neutral: Info, primary: Info, good: CircleCheck, warn: TriangleAlert, danger: CircleAlert };
export function Notice({ tone = "neutral", children, action, className }: { tone?: Tone; children: ReactNode; action?: ReactNode; className?: string }) {
  const Icon = noticeIcon[tone];
  return (
    <div role={tone === "danger" ? "alert" : undefined} className={cn("flex flex-wrap items-start gap-3 rounded-lg border-2 bg-surface px-3.5 py-3 text-sm", tones[tone], className)}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1 basis-52 text-foreground">{children}</div>
      {action && <div className="flex flex-wrap gap-2">{action}</div>}
    </div>
  );
}

/** Rien à afficher : ORIA le dit elle-même, dans une case. */
export function Empty({ title, mood = "calme", children, action }: { title: string; mood?: Mood; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="panel grid overflow-hidden rounded-xl sm:grid-cols-[13rem_1fr]">
      <div className="halo flex items-end justify-center border-b-2 border-ink pt-3 sm:border-r-2 sm:border-b-0"><Bust mood={mood} className="w-40 sm:w-52" /></div>
      <div className="self-center px-5 py-6 sm:px-8">
        <p className="font-display text-lg">{title}</p>
        {children && <p className="mt-1.5 max-w-md text-sm text-muted">{children}</p>}
        {action && <div className="mt-5 flex">{action}</div>}
      </div>
    </div>
  );
}

export const Loading = () => (
  <div role="status" className="flex justify-center py-16 text-muted">
    <LoaderCircle className="size-5 animate-spin" aria-hidden />
    <span className="sr-only">{t("Chargement")}</span>
  </div>
);

interface QueryLike<T> {
  data: T | undefined;
  error: Error | null;
  refetch: () => unknown;
}
/** Affiche les trois états d'une requête : chargement, échec avec nouvel essai, données. */
export function Load<T>({ query, children }: { query: QueryLike<T>; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return children(query.data);
  if (query.error)
    return (
      <Notice tone="danger" action={<Button size="sm" variant="outline" onClick={() => void query.refetch()}>{t("Réessayer")}</Button>}>
        {query.error.message}
      </Notice>
    );
  return <Loading />;
}

export function Meter({ percent, label }: { percent: number; label: string }) {
  const tone = percent >= 100 ? "bg-danger" : percent >= 80 ? "bg-warn" : "bg-primary";
  return (
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round(percent))} className="h-1.5 overflow-hidden rounded-full bg-raised">
      <div className={cn("h-full rounded-full transition-[width] duration-300", tone)} style={{ width: `${Math.min(100, percent)}%` }} />
    </div>
  );
}

export function Tabs({ tabs, value, onChange }: { tabs: { id: string; label: string }[]; value: string; onChange: (id: string) => void }) {
  return (
    <RadixTabs.Root value={value} onValueChange={onChange}>
      <RadixTabs.List className="flex gap-1 overflow-x-auto border-b border-border">
        {tabs.map((x) => (
          <RadixTabs.Trigger
            key={x.id}
            value={x.id}
            className="-mb-px border-b-4 border-transparent px-3 py-2.5 text-sm font-medium whitespace-nowrap text-muted transition-colors hover:text-foreground data-[state=active]:border-primary data-[state=active]:text-foreground"
          >
            {x.label}
          </RadixTabs.Trigger>
        ))}
      </RadixTabs.List>
    </RadixTabs.Root>
  );
}

const toastTone = { info: "neutral", error: "danger", good: "good" } as const;
export function Toasts() {
  const { toasts, dismiss } = useUi();
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-3 top-3 z-60 flex flex-col items-center gap-2 safe-top sm:left-auto sm:w-96">
      {toasts.map((x) => (
        <div key={x.id} className="pointer-events-auto w-full animate-in shadow-[4px_4px_0_var(--drop)]">
          <Notice tone={toastTone[x.tone]} action={<IconButton label={t("Fermer")} className="-my-1.5 -mr-2" onClick={() => dismiss(x.id)}><X /></IconButton>}>
            {x.text}
          </Notice>
        </div>
      ))}
    </div>
  );
}
