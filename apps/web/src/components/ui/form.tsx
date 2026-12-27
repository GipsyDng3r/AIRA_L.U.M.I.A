import { ChevronDown } from "lucide-react";
import { Switch as RadixSwitch } from "radix-ui";
import { useId, type ComponentProps, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const field =
  "w-full rounded-lg border-2 border-ink/70 bg-surface px-3 text-[15px] placeholder:text-muted/70 transition-colors hover:border-muted/50 focus:border-primary focus:outline-none focus-visible:outline-2 disabled:opacity-50";

export const Input = ({ className, ...props }: ComponentProps<"input">) => (
  <input className={cn(field, "h-10", className)} {...props} />
);

export const Textarea = ({ className, ...props }: ComponentProps<"textarea">) => (
  <textarea className={cn(field, "min-h-24 py-2 leading-relaxed", className)} {...props} />
);

/** Liste native : clavier, lecteur d'écran et sélecteur Android sont gérés par le système. */
export const Select = ({ className, children, ...props }: ComponentProps<"select">) => (
  <span className={cn("relative block", className)}>
    <select className={cn(field, "h-10 appearance-none truncate pr-9")} {...props}>
      {children}
    </select>
    <ChevronDown className="pointer-events-none absolute top-3 right-3 size-4 text-muted" aria-hidden />
  </span>
);

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-[13px] text-muted">{hint}</span>}
    </label>
  );
}

export function SwitchRow({ label, hint, ...props }: { label: string; hint?: ReactNode } & ComponentProps<typeof RadixSwitch.Root>) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-6 py-3">
      <label htmlFor={id} className="min-w-0 cursor-pointer">
        <span className="block text-sm font-medium">{label}</span>
        {hint && <span className="mt-0.5 block text-[13px] text-muted">{hint}</span>}
      </label>
      <Switch id={id} {...props} />
    </div>
  );
}

export const Switch = ({ className, ...props }: ComponentProps<typeof RadixSwitch.Root>) => (
  <RadixSwitch.Root
    className={cn("relative h-6 w-10 shrink-0 rounded-full bg-border transition-colors data-[state=checked]:bg-primary disabled:opacity-50", className)}
    {...props}
  >
    <RadixSwitch.Thumb className="block size-4.5 translate-x-0.75 rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-4.75" />
  </RadixSwitch.Root>
);
