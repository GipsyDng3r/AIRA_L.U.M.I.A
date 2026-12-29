import { QueryClientProvider } from "@tanstack/react-query";
import { lazy, Suspense, useEffect } from "react";
import { HashRouter, Navigate, Route, Routes } from "react-router";
import { Shell } from "@/components/layout/Shell";
import { Loading, Toasts } from "@/components/ui/display";
import { queryClient } from "@/lib/query";
import { Chat } from "@/pages/Chat";
import { Connect, Login, Offline, Server } from "@/pages/Welcome";
import { useSession } from "@/stores/session";

const Agents = lazy(() => import("@/pages/Agents"));
const Costs = lazy(() => import("@/pages/Costs"));
const Documents = lazy(() => import("@/pages/Documents"));
const History = lazy(() => import("@/pages/History"));
const Memory = lazy(() => import("@/pages/Memory"));
const Mission = lazy(() => import("@/pages/Mission"));
const Missions = lazy(() => import("@/pages/Missions"));
const Models = lazy(() => import("@/pages/Models"));
const Settings = lazy(() => import("@/pages/Settings"));
const Tools = lazy(() => import("@/pages/Tools"));

function Gate() {
  const { phase, start } = useSession();
  useEffect(() => void start(), [start]);
  if (phase === "loading") return <Loading />;
  if (phase === "link") return <Connect />;
  if (phase === "server") return <Server />;
  if (phase === "offline") return <Offline />;
  if (phase === "signed-out") return <Login />;
  return (
    // Routage par # : GitHub Pages et l'application Android servent des fichiers statiques.
    <HashRouter>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route element={<Shell />}>
            <Route index element={<Chat />} />
            <Route path="c/:id" element={<Chat />} />
            <Route path="historique" element={<History />} />
            <Route path="agents" element={<Agents />} />
            <Route path="missions" element={<Missions />} />
            <Route path="missions/:id" element={<Mission />} />
            <Route path="memoire" element={<Memory />} />
            <Route path="documents" element={<Documents />} />
            <Route path="modeles" element={<Models />} />
            <Route path="outils" element={<Tools />} />
            <Route path="couts" element={<Costs />} />
            <Route path="parametres" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </Suspense>
    </HashRouter>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Gate />
      <Toasts />
    </QueryClientProvider>
  );
}
