import { Network } from "@capacitor/network";
import { useEffect, useRef, useState } from "react";
import { t } from "@/i18n";
import { useSession } from "@/stores/session";
import { useGet } from "./hooks";
import { isFinal, missionStatus, scopes } from "./labels";
import { notify } from "./platform";
import { queryClient } from "./query";
import type { Mission, MissionStatus } from "./types";

export function useOnline(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    void Network.getStatus().then((s) => setOnline(s.connected));
    const listener = Network.addListener("networkStatusChange", (s) => {
      setOnline(s.connected);
      if (s.connected) void queryClient.invalidateQueries();
    });
    return () => void listener.then((l) => l.remove());
  }, []);
  return online;
}

interface Alert {
  id: string;
  scope: string;
  threshold: number;
}

/** Surveille missions et budget tant que l'application est ouverte, et prévient des changements importants. */
export function useWatchers(): void {
  const wanted = useSession((s) => s.user?.settings.notifications ?? false);
  const missions = useGet<Mission[]>(["missions"], "/missions", { refetchInterval: 10_000 });
  const alerts = useGet<Alert[]>(["alerts"], "/alerts", { refetchInterval: 60_000 });
  const known = useRef<Map<string, MissionStatus> | null>(null);
  const seen = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (!missions.data) return;
    const before = known.current;
    known.current = new Map(missions.data.map((m) => [m.id, m.status]));
    if (!before) return; // premier chargement : rien de nouveau à annoncer
    for (const m of missions.data) {
      if (before.get(m.id) === m.status) continue;
      if (m.status.startsWith("awaiting")) void queryClient.invalidateQueries({ queryKey: ["approvals"] });
      const worthTelling = m.status !== "cancelled" && (isFinal(m.status) || m.status.startsWith("awaiting") || m.status === "paused");
      if (wanted && worthTelling) void notify(m.title, missionStatus[m.status].label);
    }
  }, [missions.data, wanted]);

  useEffect(() => {
    if (!alerts.data) return;
    const before = seen.current;
    seen.current = new Set(alerts.data.map((a) => a.id));
    if (!before || !wanted) return;
    const fresh = alerts.data.find((a) => !before.has(a.id));
    if (fresh) void notify(t("Budget"), t("{scope} : {n} % du budget atteint", { scope: scopes[fresh.scope] ?? fresh.scope, n: fresh.threshold }));
  }, [alerts.data, wanted]);
}
