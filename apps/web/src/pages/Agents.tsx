import { Link } from "react-router";
import { Page } from "@/components/layout/Shell";
import { Button } from "@/components/ui/button";
import { Badge, Card, Load } from "@/components/ui/display";
import { t } from "@/i18n";
import { useGet } from "@/lib/hooks";
import { risks } from "@/lib/labels";
import type { Tool } from "@/lib/types";

interface Agent {
  id: string;
  label: string;
  description: string;
  active: number;
  tools: Pick<Tool, "name" | "label" | "risk" | "unavailable">[];
}

export default function Agents() {
  const agents = useGet<Agent[]>(["missions", "agents"], "/agents", { refetchInterval: 5_000 });
  return (
    <Page title={t("Agents")} description={t("Chaque agent n'a accès qu'aux outils de sa liste, et seulement si tu les as autorisés. Ils travaillent l'un après l'autre, dans l'ordre du plan.")} action={<Button asChild><Link to="/missions?nouvelle=1">{t("Lancer une mission")}</Link></Button>}>
      <Load query={agents}>
        {(list) => (
          <div className="grid gap-4 md:grid-cols-2">
            {list.map((a) => (
              <Card key={a.id}>
                <div className="flex items-center justify-between gap-3">
                  <h2 className="font-semibold">{a.label}</h2>
                  <Badge tone={a.active ? "primary" : "neutral"}>{a.active ? t("Au travail") : t("Disponible")}</Badge>
                </div>
                <p className="mt-1.5 text-sm text-muted">{a.description}</p>
                {a.tools.length ? (
                  <ul className="mt-3 flex flex-wrap gap-1.5">
                    {a.tools.map((x) => (
                      <li key={x.name}><Badge tone={x.unavailable ? "neutral" : risks[x.risk].tone} title={x.unavailable ?? risks[x.risk].label} className={x.unavailable ? "line-through opacity-70" : ""}>{x.label}</Badge></li>
                    ))}
                  </ul>
                ) : <p className="mt-3 text-[13px] text-muted">{t("N'utilise aucun outil.")}</p>}
              </Card>
            ))}
          </div>
        )}
      </Load>
      <p className="text-sm text-muted">{t("Les outils barrés ne sont pas configurés sur ce serveur.")} <Link to="/outils" className="text-secondary underline underline-offset-3">{t("Gérer les permissions")}</Link></p>
    </Page>
  );
}
