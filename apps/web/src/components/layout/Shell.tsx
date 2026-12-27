import { Brain, History, LogOut, Menu as MenuIcon, SquarePen, Target, WifiOff, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { IconButton } from "@/components/ui/button";
import { Badge } from "@/components/ui/display";
import { t } from "@/i18n";
import { useGet } from "@/lib/hooks";
import type { Approval, Conversation } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useOnline, useWatchers } from "@/lib/watchers";
import { useSession } from "@/stores/session";
import { useUi } from "@/stores/ui";
import { nav } from "./nav";

export const Logo = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 32 32" className={cn("size-7", className)} aria-hidden>
    <path d="M9 24V8l14 16V8" fill="none" stroke="var(--primary)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="9" cy="8" r="3" fill="var(--primary)" />
    <circle cx="23" cy="24" r="3" fill="var(--secondary)" />
  </svg>
);

/** « Nexus » en katakana, tracé pour ne pas embarquer une police japonaise entière. */
export const Kana = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 100 400" className={className} fill="currentColor" aria-hidden><path d="M91 78Q82 74 76 71Q69 67 63 63V90H39V69Q27 74 13 78Q10 71 8 66Q5 61 1 56Q32 53 52 39H11V18H40V11H62V18H82L88 34Q77 47 63 57V59L77 49Q81 52 87 55Q93 57 99 58Q93 68 91 78ZM87 118 99 139Q92 153 84 163Q76 173 62 179Q56 182 45 184Q33 187 19 189Q14 176 4 164Q11 164 14 164Q5 154 -2 150Q18 137 21 111H47Q46 113 45 118ZM68 140H38Q32 155 23 163Q32 162 39 161Q46 159 51 157Q56 154 61 150Q65 146 68 140ZM96 220V242H87Q87 258 79 268Q71 278 58 282Q46 287 28 289Q24 282 21 276Q17 271 11 266Q28 265 39 263Q50 260 55 255Q60 250 61 242H40V259H14V242H4V220H14V212H40V220H59Q59 218 57 212H83L85 220ZM85 389Q72 383 55 374Q39 383 20 389Q16 383 12 377Q8 372 2 365Q24 363 38 356Q53 349 63 338H8V316L84 316L94 337Q85 350 74 360Q86 364 97 365Q89 379 85 389Z" /></svg>
);

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { user, leave } = useSession();
  const approvals = useGet<Approval[]>(["approvals"], "/approvals", { refetchInterval: 15_000 });
  const recent = useGet<{ items: Conversation[] }>(["conversations", "recent"], "/conversations?limit=12");
  const waiting = approvals.data?.length ?? 0;
  return (
    <div className="tone flex h-full flex-col bg-surface">
      <Link to="/" onClick={onNavigate} className="flex items-center gap-2.5 px-4 pt-4 pb-3 font-display text-lg">
        <Logo /> NEXUS AI
      </Link>
      <nav aria-label={t("Navigation principale")} className="px-2">
        {nav.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === "/"}
            onClick={onNavigate}
            className={({ isActive }) =>
              cn(
                "flex min-h-9 items-center gap-3 rounded-lg px-2.5 text-sm transition-colors focus-visible:-outline-offset-2",
                isActive ? "bg-primary font-semibold text-on-primary [clip-path:polygon(0_0,100%_0,calc(100%-10px)_100%,0_100%)]" : "text-muted hover:bg-raised hover:text-foreground",
              )
            }
          >
            <Icon className="size-4 shrink-0" aria-hidden />
            <span className="truncate">{label}</span>
            {to === "/missions" && waiting > 0 && (
              <Badge tone="warn" className="mr-2 ml-auto bg-surface" title={t("Validations en attente")}>{waiting}</Badge>
            )}
          </NavLink>
        ))}
      </nav>
      <div className="mt-3 min-h-0 flex-1 overflow-y-auto border-t border-border px-2 py-3">
        <h2 className="px-2.5 pb-1.5 text-xs font-medium text-muted">{t("Conversations récentes")}</h2>
        {recent.data?.items.map((c) => (
          <NavLink
            key={c.id}
            to={`/c/${c.id}`}
            onClick={onNavigate}
            className={({ isActive }) =>
              cn("block truncate rounded-lg px-2.5 py-1.5 text-sm", isActive ? "bg-raised text-foreground" : "text-muted hover:bg-raised hover:text-foreground")
            }
          >
            {c.title}
          </NavLink>
        ))}
        {recent.data?.items.length === 0 && <p className="px-2.5 text-[13px] text-muted">{t("Aucune conversation enregistrée.")}</p>}
      </div>
      <div className="flex items-center gap-2 border-t border-border px-4 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
        <div className="min-w-0 flex-1 truncate text-sm">{user?.display_name || user?.email}</div>
        <IconButton label={t("Se déconnecter")} onClick={() => void leave()}><LogOut /></IconButton>
      </div>
    </div>
  );
}

const mobileNav = [
  { to: "/", label: t("Discuter"), icon: SquarePen },
  { to: "/historique", label: t("Historique"), icon: History },
  { to: "/missions", label: t("Missions"), icon: Target },
  { to: "/memoire", label: t("Mémoire"), icon: Brain },
];

export function Shell() {
  const online = useOnline();
  const { sidebarOpen, setSidebar } = useUi();
  const { pathname } = useLocation();
  useWatchers();
  useEffect(() => setSidebar(false), [pathname, setSidebar]);
  const inChat = pathname === "/" || pathname.startsWith("/c/");
  return (
    <div className="flex h-full safe-top">
      <aside className="hidden w-64 shrink-0 border-r-2 border-ink lg:block"><Sidebar /></aside>
      <Dialog.Root open={sidebarOpen} onOpenChange={setSidebar}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 animate-in lg:hidden" />
          <Dialog.Content aria-describedby={undefined} className="fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] border-r-2 border-ink bg-surface safe-top focus:outline-none lg:hidden">
            <Dialog.Title className="sr-only">{t("Menu")}</Dialog.Title>
            <Dialog.Close asChild>
              <IconButton label={t("Fermer le menu")} className="absolute top-4 right-3 z-10"><X /></IconButton>
            </Dialog.Close>
            <Sidebar onNavigate={() => setSidebar(false)} />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <div className="flex min-w-0 flex-1 flex-col">
        {!online && (
          <p role="status" className="flex items-center justify-center gap-2 border-b border-warn/40 bg-surface px-4 py-2 text-sm text-warn">
            <WifiOff className="size-4" aria-hidden /> {t("Hors connexion. Les données déjà chargées restent lisibles.")}
          </p>
        )}
        <main className="min-h-0 flex-1"><Outlet /></main>
        {!inChat && (
          <nav aria-label={t("Navigation rapide")} className="flex border-t-2 border-ink bg-surface safe-bottom lg:hidden">
            {mobileNav.map(({ to, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                end={to === "/"}
                className={({ isActive }) => cn("flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px]", isActive ? "text-primary" : "text-muted")}
              >
                <Icon className="size-5" aria-hidden /> {label}
              </NavLink>
            ))}
            <button type="button" onClick={() => setSidebar(true)} className="flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] text-muted">
              <MenuIcon className="size-5" aria-hidden /> {t("Menu")}
            </button>
          </nav>
        )}
      </div>
    </div>
  );
}

export function MenuButton() {
  return (
    <IconButton label={t("Ouvrir le menu")} className="lg:hidden" onClick={() => useUi.getState().setSidebar(true)}><MenuIcon /></IconButton>
  );
}

export function Page({ title, description, action, children }: { title: string; description?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="tone h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl space-y-5 px-4 py-6 sm:px-8 sm:py-8">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 basis-72">
            <h1 className="font-display text-2xl sm:text-3xl">{title}</h1>
            {description && <p className="mt-1 max-w-prose text-sm text-muted">{description}</p>}
          </div>
          {action && <div className="flex flex-wrap gap-2">{action}</div>}
        </header>
        {children}
      </div>
    </div>
  );
}
