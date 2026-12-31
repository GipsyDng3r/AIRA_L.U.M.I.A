import { useQueryClient } from "@tanstack/react-query";
import { Bot, X } from "lucide-react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { Face, Scene, useGreeting } from "@/components/Aira";
import { MenuButton } from "@/components/layout/Shell";
import { Button, IconButton } from "@/components/ui/button";
import { Badge, Loading, Meter, Notice } from "@/components/ui/display";
import { Confirm } from "@/components/ui/overlay";
import { Composer } from "@/features/chat/Composer";
import { FileChip, LiveView, MessageView, SummaryMark } from "@/features/chat/MessageView";
import { Preview } from "@/features/chat/Preview";
import { BLOCK, isPage, pages, PreviewContext } from "@/features/chat/preview";
import { ModelPicker, ModePicker, PrivacyPicker, useModels } from "@/features/chat/pickers";
import { ConversationMenu } from "@/features/ConversationMenu";
import { MissionCard } from "@/features/MissionCard";
import { money, t } from "@/i18n";
import { api } from "@/lib/api";
import { useAct, useGet } from "@/lib/hooks";
import { agentLabels, isFinal, scopes } from "@/lib/labels";
import type { BudgetState, Conversation, ConversationDetail, Doc, Message, Mission } from "@/lib/types";
import { cn } from "@/lib/utils";
import { INCOGNITO, useChat, type Draft, type IncognitoFile } from "@/stores/chat";
import { useSession } from "@/stores/session";
import { setSystemBars } from "@/lib/platform";
import { applyTheme, toastError, useUi } from "@/stores/ui";

const ideas = [
  { label: t("Dessiner une image"), start: t("Dessine") },
  { label: t("Créer un PDF"), start: t("Crée un PDF sur") },
  { label: t("Faire un tableau Excel"), start: t("Fais-moi un tableau Excel de") },
  { label: t("Résumer un document"), start: t("Résume ce document :") },
];
const incognitoMode = (mode: Draft["mode"]) => (mode === "chat" ? "chat" : "auto");

export function Chat() {
  const { id } = useParams();
  const navigate = useNavigate();
  const client = useQueryClient();
  const user = useSession((s) => s.user)!;
  const chat = useChat();
  const conversation = useGet<ConversationDetail>(["conversation", id], `/conversations/${id}`, { enabled: !!id });
  const missions = useGet<Mission[]>(["missions"], "/missions");
  const budget = useGet<{ state: BudgetState }>(["usage", "budget"], "/budget");
  const models = useModels();

  const c = id ? conversation.data : undefined;
  const { incognito } = chat;
  const s = user.settings;
  const draft: Draft = chat.draft ?? {
    privacy: incognito.messages.length ? "incognito" : s.default_privacy,
    mode: s.default_mode,
    strategy: s.default_strategy,
    forced_model: null,
    project_id: null,
  };
  const isIncognito = !id && draft.privacy === "incognito";
  const config: Draft = c
    ? { privacy: c.privacy_mode, mode: c.operating_mode, strategy: c.strategy, forced_model: c.forced_model, project_id: c.project_id }
    : isIncognito ? { ...draft, mode: incognitoMode(draft.mode) } : draft;
  const key = isIncognito ? INCOGNITO : (id ?? "");
  const live = chat.live[key];
  const failure = chat.failures[key];
  const all: Message[] = isIncognito ? incognito.messages : (c?.messages ?? []);
  // L'échec en cours est présenté une seule fois, dans l'avis qui propose quoi faire.
  const messages = failure && all.at(-1)?.status === "error" && !all.at(-1)?.content ? all.slice(0, -1) : all;
  const summarized = c?.summary && c.summary_until ? Date.parse(c.summary_until) : null;
  const recentFrom = summarized === null ? -1 : messages.findIndex((m) => Date.parse(m.created_at) > summarized);
  const active = id ? (missions.data ?? []).filter((m) => m.conversation_id === id && !isFinal(m.status)) : [];
  const working = (missions.data ?? []).filter((m) => m.status === "running");

  // Une mission terminée ajoute son rapport à la conversation.
  const activeCount = active.length;
  useEffect(() => {
    if (id && !activeCount) void client.invalidateQueries({ queryKey: ["conversation", id] });
  }, [id, activeCount, client]);

  const patch = useAct((body: Partial<Conversation>) => api.patch(`/conversations/${id}`, body), ["conversation", "conversations"]);
  const change = (p: Partial<Draft>) => {
    if (!id) return chat.setDraft({ ...draft, ...p });
    if (p.privacy === "incognito") {
      chat.setDraft({ ...config, privacy: "incognito", forced_model: null });
      return void navigate("/");
    }
    patch.mutate({
      ...(p.mode && { operating_mode: p.mode }),
      ...(p.strategy && { strategy: p.strategy }),
      ...(p.privacy && { privacy_mode: p.privacy as "memory" | "local" }),
      ...("forced_model" in p && { forced_model: p.forced_model }),
    });
  };

  const send = async (content: string, files: File[]): Promise<boolean> => {
    chat.clearFailure(key);
    try {
      if (isIncognito) {
        const extracted: IncognitoFile[] = [];
        for (const f of files) extracted.push(await api.upload<IncognitoFile>("/incognito/extract", f));
        chat.setIncognito({ files: [...incognito.files, ...extracted], mode: incognitoMode(config.mode), strategy: config.strategy, forced_model: config.forced_model });
        void chat.sendIncognito(content);
        return true;
      }
      let target = id;
      if (!target) {
        const { privacy, mode, ...rest } = config;
        target = (await api.post<Conversation>("/conversations", { ...rest, privacy_mode: privacy, operating_mode: mode })).id;
      }
      const docs: Doc[] = [];
      for (const f of files) docs.push(await api.upload<Doc>(`/documents?conversation_id=${target}`, f));
      if (!id) {
        // La conversation doit être en cache avant l'envoi, pour y afficher la question aussitôt.
        await client.fetchQuery({ queryKey: ["conversation", target], queryFn: () => api.get(`/conversations/${target}`) });
        chat.setDraft(null);
        await navigate(`/c/${target}`, { replace: true });
      }
      void chat.send(target, content, { document_ids: docs.map((d) => d.id), attachments: docs });
      return true;
    } catch (e) {
      toastError(e);
      return false;
    }
  };
  const retryWith = async (model: string) => {
    if (isIncognito) {
      chat.setDraft({ ...draft, forced_model: model });
      chat.setIncognito({ forced_model: model });
    } else await patch.mutateAsync({ forced_model: model });
    await chat.retry(key);
  };

  // Une idée ne vaut que pour la visite en cours : revenir à l'accueil redonne une saisie vide.
  const { key: visit } = useLocation();
  const [picked, setPicked] = useState({ visit, text: "" });
  const idea = picked.visit === visit ? picked.text : "";
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useEffect(() => {
    pinned.current = true;
  }, [key]);
  useEffect(() => {
    if (pinned.current) scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [messages.length, live?.text, live?.notes, failure, activeCount, key]);
  // Une image agrandit la page une fois chargée : la fin de la conversation reste en vue.
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!content.current) return;
    const observer = new ResizeObserver(() => pinned.current && scroller.current?.scrollTo({ top: scroller.current.scrollHeight }));
    observer.observe(content.current);
    return () => observer.disconnect();
  }, []);

  // L'aperçu est dans l'adresse : le bouton retour du téléphone le referme.
  const [params, setParams] = useSearchParams();
  const shown = params.get("apercu");
  const [block, setBlock] = useState("");
  const show = useCallback((name: string) => setParams({ apercu: name }, { replace: shown !== null }), [setParams, shown]);
  const hide = useCallback(() => setParams({}, { replace: true }), [setParams]);
  const preview = useMemo(() => ({
    open: show,
    openBlock: (source: string) => {
      setBlock(source);
      show(BLOCK);
    },
  }), [show]);
  const drafts = pages([...messages.filter((m) => m.role === "assistant").flatMap((m) => m.attachments), ...(live?.files ?? [])]);
  const versions = drafts.filter((f) => f.name === shown);
  // Sur un grand écran, une page tout juste créée s'affiche d'elle-même à côté de la conversation.
  const fresh = chat.arrived[key];
  const { see } = chat;
  useEffect(() => {
    if (!fresh) return;
    see(key);
    if (isPage(fresh.name) && window.matchMedia("(min-width: 64rem)").matches) show(fresh.name);
  }, [fresh, key, see, show]);

  const state = chat.budget ?? budget.data?.state;
  const tightest = state?.scopes.filter((x) => x.scope === "monthly" || x.scope === "daily" || id).toSorted((a, b) => b.percent - a.percent)[0];
  const memoryOn = config.privacy !== "incognito" && s.use_memory;
  const home = !messages.length && !live && !(id && !c);
  const greeting = useGreeting();
  // L'accueil est une scène de nuit, quel que soit le thème : les icônes du système s'y accordent.
  const theme = useUi((u) => u.theme);
  useEffect(() => {
    if (!home) return;
    setSystemBars(false);
    return () => applyTheme(theme);
  }, [home, theme]);

  if (id && conversation.error)
    return (
      <div className="mx-auto max-w-lg p-6 pt-20">
        <Notice tone="danger" action={<Button size="sm" variant="outline" asChild><Link to="/">{t("Nouvelle conversation")}</Link></Button>}>{conversation.error.message}</Notice>
      </div>
    );

  return (
    <PreviewContext value={preview}>
    <div className="flex h-full">
    <div className={cn("flex h-full min-w-0 flex-1 flex-col", home && "dark text-foreground")}>
      {home && <Scene mood={greeting.mood} talking={greeting.talking} />}
      <header className="flex min-h-16 items-center gap-2 px-3 sm:px-5">
        <MenuButton />
        <h1 className="min-w-0 flex-1 truncate font-medium">{c?.title ?? (isIncognito ? t("Session incognito") : t("Nouvelle conversation"))}</h1>
        {working[0] && (
          <Link to={`/missions/${working[0].id}`} className="hidden sm:block">
            <Badge tone="primary"><Bot aria-hidden />{t("{agent} au travail", { agent: agentLabels[working[0].current_agent ?? "orchestrateur"] ?? t("Agent") })}{working.length > 1 && ` +${working.length - 1}`}</Badge>
          </Link>
        )}
        {isIncognito && messages.length > 0 && (
          <Confirm title={t("Effacer cette session ?")} description={t("Les messages n'existent que dans cette fenêtre. Ils seront perdus.")} action={t("Effacer")} onConfirm={() => {
            chat.clearIncognito();
            chat.setDraft(null);
          }}>
            <Button size="sm" variant="outline">{t("Effacer la session")}</Button>
          </Confirm>
        )}
        {c && <ConversationMenu conversation={c} onDeleted={() => void navigate("/")} />}
      </header>

      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className={cn("min-h-0 flex-1 overflow-y-auto")}
      >
        <div ref={content} className="mx-auto flex min-h-full max-w-3xl flex-col gap-7 px-4 py-6 sm:px-6">
          {id && !c && <Loading />}
          {home && (
            <div className="flex flex-1 flex-col lg:justify-center">
              {/* Clavier ouvert, il ne reste qu'elle et la saisie. Elle est dans le décor : cette zone transparente la rend sensible au toucher. */}
              <button type="button" aria-label={t("Faire rire Aira")} onClick={greeting.laugh} className="min-h-24 flex-1 rounded-3xl lg:absolute lg:top-20 lg:right-[6vw] lg:h-1/2 lg:w-[22vw]" />
              <div className="space-y-4 lg:max-w-[62%]">
              <div className="text-center lg:text-left max-lg:[@media(height<36rem)]:hidden">
                <h2 className="font-display text-3xl leading-tight lg:text-5xl"><span className="block bg-(image:--fill) bg-clip-text text-transparent dark:brightness-150">{user.display_name ? t("Salut {name} !", { name: user.display_name }) : t("Salut !")}</span> {t("On commence par quoi ?")}</h2>
              </div>
              <ul className="flex flex-wrap max-lg:[@media(height<36rem)]:hidden justify-center gap-2 lg:justify-start">
                {ideas.map((x) => <li key={x.label}><Button size="sm" variant="outline" className="bg-solid/60 font-normal backdrop-blur-md" onClick={() => setPicked({ visit, text: x.start })}>{x.label}</Button></li>)}
              </ul>
              {models.data && !models.data.items.some((m) => m.enabled) && (
                <Notice tone="warn" action={<Button size="sm" asChild><Link to="/modeles">{t("Configurer les modèles")}</Link></Button>}>
                  {t("Aucun modèle n'est disponible pour l'instant. Enregistre ta clé OpenRouter pour commencer.")}
                </Notice>
              )}
              {isIncognito && (
                <Notice tone="primary">
                  {t("Aira n'enregistre ni tes messages ni les réponses, et ne consulte pas ta mémoire. Seul le coût est conservé. Le fournisseur du modèle reçoit tout de même le texte et applique ses propres règles de conservation. Fermer la fenêtre efface la session.")}
                </Notice>
              )}
              {config.privacy === "local" && <Notice tone="good">{t("Tout reste sur ton serveur : aucun appel à OpenRouter ni à une autre API externe.")}</Notice>}
              </div>
            </div>
          )}
          {messages.map((m, i) => (
            <Fragment key={m.id}>
            {i > 0 && i === recentFrom && <SummaryMark text={c!.summary!} />}
            <MessageView message={m} onRetry={i === messages.length - 1 && m.role === "assistant" && !live && !m.meta.mission_id ? () => void chat.retry(key) : undefined} onAnswer={id && i === messages.length - 1 && !live ? (text) => void chat.send(id, text) : undefined} />
            </Fragment>
          ))}
          {live && <LiveView live={live} />}
          {active.map((m) => <MissionCard key={m.id} mission={m} />)}
          {failure && (
            <div className="flex items-start gap-3.5">
            <Face mood="desolee" className="hidden sm:block" />
            <Notice tone="danger" className="min-w-0 flex-1" action={
              <>
                {failure.code === "confirmation_budget" && <Button size="sm" onClick={() => void chat.retry(key, { confirm_over_budget: true })}>{t("Continuer malgré le budget")}</Button>}
                {failure.online && <Button size="sm" onClick={() => void chat.retry(key, { online: failure.online })}>{t("Envoyer à {name}", { name: failure.onlineName ?? "" })}</Button>}
                {failure.code === "budget_atteint" && <Button size="sm" variant="outline" asChild><Link to="/couts">{t("Voir le budget")}</Link></Button>}
                {failure.code === "aucun_modele_local" && <Button size="sm" variant="outline" asChild><Link to="/modeles">{t("Voir les modèles")}</Link></Button>}
                {failure.alternative && <Button size="sm" onClick={() => void retryWith(failure.alternative!.id).catch(toastError)}>{t("Essayer {name}", { name: failure.alternative.name })}</Button>}
                {failure.code !== "confirmation_budget" && <Button size="sm" variant="outline" onClick={() => void chat.retry(key)}>{t("Réessayer")}</Button>}
              </>
            }>{failure.message}</Notice>
            </div>
          )}
        </div>
      </div>

      <div className="mx-auto w-full max-w-3xl px-3 pb-[max(0.75rem,var(--safe-bottom))] sm:px-6">
        {isIncognito && incognito.files.length > 0 && (
          <ul className="mb-2 flex flex-wrap gap-2">
            {incognito.files.map((f, i) => (
              <li key={i}><FileChip name={f.name}><IconButton label={t("Retirer {name}", { name: f.name })} className="-my-1.5 -mr-2 size-7" onClick={() => chat.setIncognito({ files: incognito.files.filter((_, j) => j !== i) })}><X /></IconButton></FileChip></li>
            ))}
          </ul>
        )}
        <Composer key={`${key}${idea}`} initial={idea ? `${idea} ` : ""} running={!!live} localOnly={config.privacy === "local"} maxFiles={isIncognito ? 5 : 20} onSend={send} onStop={() => chat.stop(key)}>
          <ModePicker mode={config.mode} strategy={config.strategy} incognito={isIncognito} onChange={change} />
          <ModelPicker value={config.forced_model} localOnly={config.privacy === "local"} onChange={(forced_model) => change({ forced_model })} />
          <PrivacyPicker
            value={config.privacy}
            locked={c?.privacy_mode === "local" && messages.length ? { memory: t("Une conversation 100 % locale ne peut pas être envoyée à un modèle externe.") } : isIncognito && messages.length ? { memory: t("Efface d'abord la session incognito."), local: t("Efface d'abord la session incognito.") } : undefined}
            onChange={(privacy) => change({ privacy, forced_model: privacy === "local" ? null : config.forced_model })}
          />
        </Composer>
        <div className="mt-2 flex min-h-5 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-1 text-xs text-muted">
          <span>{config.privacy === "incognito" ? t("Rien n'est enregistré") : memoryOn ? t("Mémoire active") : t("Mémoire désactivée")}</span>
          <span className="flex items-center gap-2">
            {c && <span>{t("Conversation : {x}", { x: money(c.spent_usd) })}</span>}
            {tightest && (
              <Link to="/couts" className="flex items-center gap-2 hover:text-foreground">
                <span>{scopes[tightest.scope]} : {money(tightest.spent_usd)} / {money(tightest.limit_usd)}</span>
                <span className="w-14"><Meter percent={tightest.percent} label={t("Budget consommé")} /></span>
              </Link>
            )}
          </span>
        </div>
      </div>
    </div>
    {(versions.length > 0 || (shown === BLOCK && block)) && (
      <Preview
        key={`${key}${shown}`}
        name={shown === BLOCK ? "extrait.html" : shown!}
        versions={versions}
        block={shown === BLOCK ? block : undefined}
        busy={!!live}
        onFix={(message) => void send(shown === BLOCK ? t("Corrige cette erreur dans le code : {message}", { message }) : t("Corrige cette erreur dans {name} : {message}", { name: shown!, message }), [])}
        onClose={hide}
      />
    )}
    </div>
    </PreviewContext>
  );
}
