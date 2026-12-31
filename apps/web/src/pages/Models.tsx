import { KeyRound, RefreshCw, Trash2 } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Page } from "@/components/layout/Shell";
import { Button, IconButton } from "@/components/ui/button";
import { Badge, Empty, Load, Notice, Section } from "@/components/ui/display";
import { Field, Input, Select, Switch, SwitchRow, Textarea } from "@/components/ui/form";
import { Confirm, Dialog } from "@/components/ui/overlay";
import { priceText, useModels } from "@/features/chat/pickers";
import { compact, money, plural, t, when } from "@/i18n";
import { api } from "@/lib/api";
import { useAct, useGet } from "@/lib/hooks";
import { privacies, providerLabels, strategies } from "@/lib/labels";
import type { Model, Privacy, PrivacyStatus, Routing, Strategy, User, UserSettings } from "@/lib/types";
import { useSession } from "@/stores/session";
import { useUi } from "@/stores/ui";

interface Provider {
  name: string;
  configured: boolean;
  models: number;
  is_local: boolean;
  source: "interface" | "serveur" | null;
}
type Report = Record<string, { configured: boolean; ok: boolean; models: number; error?: string }>;

const keyPages: Record<string, string> = {
  openrouter: "https://openrouter.ai/keys",
  onemin: "https://app.1min.ai/",
  mistral: "https://console.mistral.ai/api-keys",
  anthropic: "https://console.anthropic.com/settings/keys",
  openai: "https://platform.openai.com/api-keys",
  gemini: "https://aistudio.google.com/apikey",
};

async function refreshModels(only?: string) {
  const report = await api.post<Report>("/models/refresh");
  const failed = Object.entries(report).filter(([n, r]) => r.configured && !r.ok && (!only || n === only));
  if (failed.length) throw new Error(failed.map(([n, r]) => `${providerLabels[n] ?? n} : ${r.error}`).join(" "));
  const total = Object.values(report).reduce((sum, r) => sum + r.models, 0);
  useUi.getState().toast(t("{n} modèles disponibles.", { n: total }), "good");
}

function KeyDialog({ name, onClose }: { name: string; onClose: () => void }) {
  const [value, setValue] = useState("");
  const label = providerLabels[name]!;
  const save = useAct(async () => {
    await api.put(`/providers/${name}/credential`, { value });
    await refreshModels(name);
  }, ["providers", "models", "privacy"]);
  return (
    <Dialog open onOpenChange={onClose} title={t("Clé {name}", { name: label })} description={t("La clé est envoyée à ton serveur, qui la chiffre. Elle n'est jamais renvoyée à l'interface.")} footer={<Button type="submit" form="key" busy={save.isPending} disabled={value.trim().length < 8}>{t("Enregistrer et vérifier")}</Button>}>
      <form id="key" onSubmit={(e) => {
        e.preventDefault();
        save.mutate(undefined, { onSuccess: onClose });
      }}>
        <Field label={t("Clé d'API")} hint={<a href={keyPages[name]} target="_blank" rel="noopener noreferrer" className="text-secondary underline underline-offset-3">{t("Créer une clé chez {name}", { name: label })}</a>}>
          <Input type="password" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" autoFocus />
        </Field>
      </form>
    </Dialog>
  );
}

function Providers({ admin }: { admin: boolean }) {
  const providers = useGet<Provider[]>(["providers"], "/providers");
  const privacy = useGet<PrivacyStatus>(["privacy"], "/privacy/status");
  const { user, setUser } = useSession();
  const local = useAct(async (on: boolean) => setUser(await api.patch<User>("/me", { prefer_local: on })), []);
  const prefer = useAct(async (on: boolean) => setUser(await api.patch<User>("/me", { prefer_onemin: on })), []);
  const pcProvider = useAct(async (pc_provider: UserSettings["pc_provider"]) => setUser(await api.patch<User>("/me", { pc_provider })), []);
  const simple = useAct(async (simple_provider: UserSettings["simple_provider"]) => setUser(await api.patch<User>("/me", { simple_provider })), []);
  const [editing, setEditing] = useState<string | null>(null);
  const remove = useAct(async (name: string) => {
    await api.delete(`/providers/${name}/credential`);
    await api.post("/models/refresh");
  }, ["providers", "models"], t("Clé supprimée."));
  return (
    <Section title={t("Fournisseurs")} description={t("OpenRouter suffit : une seule clé donne accès aux modèles de tous les grands fournisseurs. Un compte 1minAI ou des clés directes peuvent s'y ajouter.")}>
      <Load query={providers}>
        {(list) => (
          <ul className="divide-y divide-border">
            {[...list].sort((a, b) => Number(b.name === "openrouter") - Number(a.name === "openrouter")).map((p) => (
              <li key={p.name} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {providerLabels[p.name] ?? p.name}
                    {p.name === "openrouter" && <Badge tone="primary">{t("Passerelle principale")}</Badge>}
                    {p.is_local && <Badge tone="good">{t("Local")}</Badge>}
                  </p>
                  <p className="text-[13px] text-muted">
                    {p.is_local && !privacy.data?.local.ready ? privacy.data?.local.reason
                      : p.configured ? (p.models ? plural(p.models, "modèle", "modèles") : t("Configuré, aucun modèle chargé"))
                      : t("Non configuré")}
                    {p.source === "serveur" && !p.is_local && ` ${t("(clé définie dans le fichier .env du serveur)")}`}
                  </p>
                </div>
                {admin && !p.is_local && (
                  <>
                    <Button size="sm" variant={p.configured || p.name !== "openrouter" ? "outline" : "primary"} onClick={() => setEditing(p.name)}><KeyRound />{p.configured ? t("Remplacer la clé") : t("Ajouter une clé")}</Button>
                    {p.source === "interface" && (
                      <Confirm title={t("Supprimer la clé {name} ?", { name: providerLabels[p.name]! })} description={t("Ses modèles ne seront plus utilisables. La clé reste valide chez le fournisseur tant que tu ne l'y révoques pas.")} action={t("Supprimer")} onConfirm={() => remove.mutateAsync(p.name)}>
                        <IconButton label={t("Supprimer la clé")}><Trash2 /></IconButton>
                      </Confirm>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </Load>
      {providers.data?.some((p) => p.is_local && p.configured) && (
        <SwitchRow
          label={t("Mon PC d'abord")}
          hint={t("Le modèle installé sur ton PC répond à tout tant qu'il est joignable. S'il est éteint ou n'y arrive pas, 1minAI prend le relais, puis les modèles gratuits d'OpenRouter. Aira te demande avant d'envoyer un document, des données de ton PC ou une demande sur la maison, et avant d'utiliser un modèle payant d'OpenRouter. Tes souvenirs restent aussi chez toi. Pour choisir un service toi-même, écris par exemple « avec OpenRouter ».")}
          checked={user!.settings.prefer_local}
          disabled={local.isPending}
          onCheckedChange={(v) => local.mutate(v)}
        />
      )}
      {providers.data?.some((p) => p.name === "onemin" && p.configured) && (
        <SwitchRow
          label={t("Utiliser d'abord mes crédits 1minAI")}
          hint={t("Dès qu'un de ses modèles convient. Si les crédits sont épuisés, OpenRouter prend le relais. Les images et le mode incognito passent toujours ailleurs. 1minAI ne donne pas le coût en crédits : Aira affiche un équivalent en dollars.")}
          checked={user!.settings.prefer_onemin}
          disabled={prefer.isPending}
          onCheckedChange={(v) => prefer.mutate(v)}
        />
      )}
      {providers.data?.some((p) => (p.name === "mistral" || p.name === "openai") && p.configured) && (
        <div className="py-3">
          <Field label={t("Questions simples")} hint={t("Questions courantes, météo, traductions et textes courts. Si ce fournisseur ne répond pas, un autre prend le relais. L'API de Mistral et celle d'OpenAI demandent un crédit prépayé : leur offre gratuite ne suffit pas. Après avoir ajouté du crédit, actualise le registre. Mistral peut utiliser tes échanges pour s'entraîner, sauf si tu le désactives dans son espace d'administration, menu Privacy. Ce refus ne vaut pas pour ses modèles en avant-première, comme Mistral 5 Nano. Il ne sert jamais en mode incognito.")}>
            <Select value={user!.settings.simple_provider} disabled={simple.isPending} onChange={(e) => simple.mutate(e.target.value as UserSettings["simple_provider"])}>
              <option value="auto">{t("Automatique : Mistral, sinon OpenAI")}</option>
              <option value="mistral">Mistral</option>
              <option value="openai">OpenAI</option>
              <option value="none">{t("Comme les autres questions")}</option>
            </Select>
          </Field>
        </div>
      )}
      {providers.data?.some((p) => p.name === "mistral" && p.configured) && (
        <div className="py-3">
          <Field label={t("Données du PC")} hint={t("Ce qu'Aira voit et lit sur ton PC ne part sans te demander que vers le fournisseur choisi ici, dans l'Union européenne ou en Suisse, Norvège, Islande et Liechtenstein. Sinon, elle te demande ton accord en nommant le fournisseur. Avant de choisir Mistral : ajoute du crédit, active le paiement à l'usage, puis désactive « Anonymous improvement data » dans son espace d'administration, menu Privacy. Mistral garde les échanges 30 jours contre les abus, et ce service européen coûte 10 % de plus.")}>
            <Select value={user!.settings.pc_provider} disabled={pcProvider.isPending} onChange={(e) => pcProvider.mutate(e.target.value as UserSettings["pc_provider"])}>
              <option value="none">{t("Toujours me demander")}</option>
              <option value="mistral">{t("Mistral, service européen : mon compte est réglé")}</option>
            </Select>
          </Field>
        </div>
      )}
      {!admin && <p className="mt-2 text-[13px] text-muted">{t("Seul un administrateur peut modifier les clés.")}</p>}
      {editing && <KeyDialog name={editing} onClose={() => setEditing(null)} />}
    </Section>
  );
}

const maker = (id: string) => {
  const [brand, name] = id.split("/") as [string, string];
  return `${name.replaceAll("-", " ")} (${brand})`;
};
function ImageModels() {
  const models = useGet<{ id: string; price_usd: number | null }[]>(["image-models"], "/image-models");
  const { user, setUser } = useSession();
  const choose = useAct(async (image_model: string) => setUser(await api.patch<User>("/me", { image_model })), []);
  return (
    <Section title={t("Création d'images")} description={t("Aira dessine avec ta clé OpenRouter. Les prix sont ceux du moment, pour une image de taille courante. En automatique, le modèle suit la stratégie : économique, équilibrée ou qualité. Le mode incognito prend toujours un modèle sans conservation des données.")}>
      <Load query={models}>
        {(list) => (
          <Field label={t("Modèle d'images")}>
            <Select value={user!.settings.image_model} disabled={choose.isPending} onChange={(e) => choose.mutate(e.target.value)}>
              <option value="auto">{t("Automatique")}</option>
              {list.map((m) => <option key={m.id} value={m.id}>{maker(m.id)}, {m.price_usd == null ? t("prix inconnu") : t("environ {x} par image", { x: money(m.price_usd) })}</option>)}
            </Select>
          </Field>
        )}
      </Load>
    </Section>
  );
}

function RouterPreview() {
  const [prompt, setPrompt] = useState("");
  const [strategy, setStrategy] = useState<Strategy>("balanced");
  const [privacy, setPrivacy] = useState<Privacy>("memory");
  const run = useAct(() => api.post<Routing>("/router/preview", { prompt, strategy, privacy }), []);
  const r = run.data;
  return (
    <Section title={t("Essayer le routeur")} description={t("Montre quel modèle serait choisi et pourquoi. Aucun modèle n'est appelé, rien n'est facturé.")}>
      <form className="space-y-3" onSubmit={(e) => {
        e.preventDefault();
        run.mutate();
      }}>
        <Textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} aria-label={t("Demande à tester")} placeholder={t("Par exemple : corrige cette fonction Python qui boucle sans fin")} className="min-h-20" />
        <div className="flex flex-wrap gap-3">
          <Select value={strategy} onChange={(e) => setStrategy(e.target.value as Strategy)} aria-label={t("Stratégie de coût")} className="basis-40">{strategies.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</Select>
          <Select value={privacy} onChange={(e) => setPrivacy(e.target.value as Privacy)} aria-label={t("Confidentialité")} className="basis-40">{privacies.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</Select>
          <Button type="submit" variant="outline" busy={run.isPending} disabled={!prompt.trim()}>{t("Voir le choix")}</Button>
        </div>
      </form>
      {r && (
        <div className="mt-4 rounded-lg bg-raised p-4 text-sm">
          <p className="font-medium">{r.model_name} <span className="font-normal text-muted">{t("pour une demande « {task} »", { task: r.task_label })}</span></p>
          <ul className="mt-2 list-disc space-y-0.5 pl-4 text-muted">{r.reasons.map((x) => <li key={x}>{x}</li>)}</ul>
          <p className="mt-2 text-muted">{t("Coût estimé : {x}", { x: money(r.estimated_cost) })}{r.alternative && t(". Autre possibilité : {name}", { name: r.alternative.name })}</p>
        </div>
      )}
    </Section>
  );
}

const SHOWN = 60;
const capabilityLabels: Record<string, string> = { vision: t("Vision"), tools: t("Outils"), reasoning: t("Raisonnement"), json: t("Sortie structurée") };

export default function Models() {
  const admin = useSession((s) => s.user!.role === "admin");
  const models = useModels();
  const [q, setQ] = useState("");
  const [provider, setProvider] = useState("");
  const query = useDeferredValue(q.toLowerCase().trim());
  const refresh = useAct(() => refreshModels(), ["models", "providers", "privacy"]);
  const toggle = useAct((m: Model) => api.patch(`/models/${m.id}`, { enabled: !m.enabled }), ["models"]);
  const age = models.data?.age_minutes;
  return (
    <Page title={t("Modèles IA")} description={age != null ? t("Catalogue et tarifs relevés {x} auprès des fournisseurs.", { x: when(new Date(models.dataUpdatedAt - age * 60_000).toISOString()) }) : undefined} action={admin && <Button variant="outline" size="sm" busy={refresh.isPending} onClick={() => refresh.mutate()}><RefreshCw />{t("Actualiser")}</Button>}>
      <Providers admin={admin} />
      <ImageModels />
      <RouterPreview />
      <Section title={t("Catalogue")} description={t("Le routeur n'utilise que les modèles activés.")}>
        <div className="mb-3 flex flex-wrap gap-3">
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Chercher un modèle")} aria-label={t("Chercher un modèle")} className="min-w-0 flex-1 basis-60" />
          <Select value={provider} onChange={(e) => setProvider(e.target.value)} aria-label={t("Fournisseur")} className="basis-48">
            <option value="">{t("Tous les fournisseurs")}</option>
            {[...new Set(models.data?.items.map((m) => m.provider))].map((p) => <option key={p} value={p}>{providerLabels[p] ?? p}</option>)}
          </Select>
        </div>
        <Load query={models}>
          {({ items }) => {
            const found = items.filter((m) => (!provider || m.provider === provider) && `${m.name} ${m.id}`.toLowerCase().includes(query));
            if (!items.length) return <Empty title={t("Aucun modèle")}>{t("Ajoute une clé OpenRouter ci-dessus pour charger le catalogue.")}</Empty>;
            if (!found.length) return <Empty mood="pense" title={t("Aucun modèle ne correspond")} />;
            return (
              <>
                <ul className="divide-y divide-border">
                  {found.slice(0, SHOWN).map((m) => (
                    <li key={m.id} className="flex items-start gap-4 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium break-words">{m.name}</p>
                        <p className="text-[13px] text-muted">
                          {[providerLabels[m.provider] ?? m.provider, priceText(m), m.context_window && t("contexte {n}", { n: compact(m.context_window) }), m.latency_ms && t("{n} s en moyenne", { n: (m.latency_ms / 1000).toFixed(1).replace(".", ",") })].filter(Boolean).join(". ")}
                        </p>
                        <p className="mt-1 flex flex-wrap gap-1.5">
                          <Badge title={m.quality_source === "benchmark" ? t("D'après des évaluations publiques") : t("Estimation interne, à prendre avec prudence")}>{m.quality_source === "benchmark" ? t("Qualité {n}/100", { n: Math.round(m.quality * 100) }) : t("Qualité estimée {n}/100", { n: Math.round(m.quality * 100) })}</Badge>
                          {m.capabilities.filter((c) => capabilityLabels[c]).map((c) => <Badge key={c}>{capabilityLabels[c]}</Badge>)}
                        </p>
                      </div>
                      <Switch checked={m.enabled} disabled={!admin || toggle.isPending} onCheckedChange={() => toggle.mutate(m)} aria-label={t("Activer {name}", { name: m.name })} />
                    </li>
                  ))}
                </ul>
                {found.length > SHOWN && <Notice className="mt-3">{t("{n} autres modèles : précise ta recherche.", { n: found.length - SHOWN })}</Notice>}
              </>
            );
          }}
        </Load>
      </Section>
    </Page>
  );
}
