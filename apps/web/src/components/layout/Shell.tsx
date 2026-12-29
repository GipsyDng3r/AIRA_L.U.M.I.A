import { Brain, History, LogOut, Menu as MenuIcon, SquarePen, Target, WifiOff, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { Wordmark } from "@/components/Aira";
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

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { user, leave } = useSession();
  const approvals = useGet<Approval[]>(["approvals"], "/approvals", { refetchInterval: 15_000 });
  const recent = useGet<{ items: Conversation[] }>(["conversations", "recent"], "/conversations?limit=12");
  const waiting = approvals.data?.length ?? 0;
  return (
    <div className="flex h-full flex-col">
      <Link to="/" onClick={onNavigate} className="block w-fit px-4 pt-4 pb-3">
        <Wordmark />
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
                "flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm transition-colors focus-visible:-outline-offset-2",
                isActive ? "bg-primary-soft font-medium text-primary" : "text-muted hover:bg-raised hover:text-foreground",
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
      <div className="flex items-center gap-2 border-t border-border px-4 pt-2.5 pb-[max(0.625rem,var(--safe-bottom))]">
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
    <div className="isolate flex h-full safe-top">
      <aside className="hidden w-68 shrink-0 p-3 pr-0 lg:block"><div className="panel h-full overflow-hidden rounded-2xl"><Sidebar /></div></aside>
      <Dialog.Root open={sidebarOpen} onOpenChange={setSidebar}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm animate-in lg:hidden" />
          <Dialog.Content aria-describedby={undefined} className="fixed inset-y-0 left-0 z-50 w-76 max-w-[85vw] rounded-r-2xl border-r border-border bg-solid safe-top focus:outline-none lg:hidden">
            <Dialog.Title className="sr-only">{t("Menu")}</Dialog.Title>
            <Dialog.Close asChild>
              <IconButton label={t("Fermer le menu")} className="absolute top-4 right-3 z-10"><X /></IconButton>
            </Dialog.Close>
            <Sidebar onNavigate={() => setSidebar(false)} />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <div className="relative flex min-w-0 flex-1 flex-col">
        {!online && (
          <p role="status" className="flex items-center justify-center gap-2 border-b border-warn/40 bg-surface px-4 py-2 text-sm text-warn">
            <WifiOff className="size-4" aria-hidden /> {t("Hors connexion. Les données déjà chargées restent lisibles.")}
          </p>
        )}
        <main className="min-h-0 flex-1"><Outlet /></main>
        {!inChat && (
          <nav aria-label={t("Navigation rapide")} className="glass absolute inset-x-3 bottom-[max(0.75rem,var(--safe-bottom))] z-30 flex rounded-full p-1.5 lg:hidden">
            {mobileNav.map(({ to, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                end={to === "/"}
                className={({ isActive }) => cn("flex min-h-13 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-full text-[11px] transition-colors", isActive ? "bg-primary-soft font-medium text-primary" : "text-muted")}
              >
                <Icon className="size-5" aria-hidden /> {label}
              </NavLink>
            ))}
            <button type="button" onClick={() => setSidebar(true)} className="flex min-h-13 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-full text-[11px] text-muted">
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
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl space-y-5 px-4 pt-6 pb-[calc(6.5rem+var(--safe-bottom))] sm:px-8 sm:pt-10 lg:pb-10">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 basis-72">
            <h1 className="font-display text-3xl sm:text-4xl">{title}</h1>
            {description && <p className="mt-1 max-w-prose text-sm text-muted">{description}</p>}
          </div>
          {action && <div className="flex flex-wrap gap-2">{action}</div>}
        </header>
        {children}
      </div>
    </div>
  );
}
