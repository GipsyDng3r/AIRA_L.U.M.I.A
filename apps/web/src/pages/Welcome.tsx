import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Face, Figure, Kana, Wordmark, type Mood } from "@/components/Aira";
import { Button } from "@/components/ui/button";
import { Load, Notice } from "@/components/ui/display";
import { Field, Input } from "@/components/ui/form";
import { t } from "@/i18n";
import { authStatus, serverUrl, setServer, signIn } from "@/lib/api";
import { useSession } from "@/stores/session";

function Frame({ title, text, mood, children }: { title: string; text?: string; mood?: Mood; children: ReactNode }) {
  return (
    <main className="h-full overflow-y-auto lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(26rem,0.8fr)]">
      <div className="relative h-[44vh] min-h-64 overflow-hidden rounded-b-3xl bg-[linear-gradient(#281f21,#1b1b26_30%,#1a1d30_65%,#121524)] lg:m-3 lg:h-auto lg:rounded-3xl">
        <div role="img" aria-label={t("Aira, une fée blonde en robe noire, bras croisés, sourit")} className="aira-fade absolute inset-0 mx-auto aspect-[2/3] h-full max-w-full lg:inset-y-0 lg:my-auto lg:h-auto lg:max-h-full">
          <Figure mood={mood} className="size-full" />
        </div>
        <Kana className="absolute top-[calc(var(--safe-top)+1rem)] right-4 h-24 text-white/85 drop-shadow-lg lg:top-8 lg:right-8 lg:h-56" />
      </div>
      <div className="flex flex-col justify-center px-5 pt-6 pb-[max(2.5rem,var(--safe-bottom))] lg:min-h-full lg:px-12 lg:py-10">
        <div className="mx-auto w-full max-w-sm">
          <Wordmark className="h-14 lg:h-20" />
          <div className="panel mt-6 rounded-2xl p-6 sm:p-7">
            <div className="flex items-center gap-3">
              {mood && <Face mood={mood} className="size-14" />}
              <h1 className="font-display text-2xl leading-tight">{title}</h1>
            </div>
            {text && <p className="mt-2 text-sm text-muted">{text}</p>}
            <div className="mt-6">{children}</div>
          </div>
        </div>
      </div>
    </main>
  );
}

function useSubmit(action: () => Promise<void>) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (x) {
      setError(x instanceof TypeError ? t("Cette adresse n'est pas valide.") : (x as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { error, busy, onSubmit };
}

export function Server() {
  const start = useSession((s) => s.start);
  const [url, setUrl] = useState(serverUrl());
  const { error, busy, onSubmit } = useSubmit(async () => {
    await setServer(url);
    await start();
  });
  return (
    <Frame title={t("Connecter Aira Server")} text={t("L'interface ne contient aucune donnée ni clé. Elle parle à Aira Server, que tu installes chez toi ou sur un serveur loué.")}>
      <form onSubmit={(e) => void onSubmit(e)} className="space-y-4">
        <Field label={t("Adresse d'Aira Server")} hint={t("L'installateur affiche cette adresse à la fin. Elle commence par https://")}>
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://api.exemple.fr" inputMode="url" autoCapitalize="none" autoCorrect="off" required autoFocus />
        </Field>
        {error && <Notice tone="danger">{error}</Notice>}
        <Button type="submit" busy={busy} className="w-full">{t("Continuer")}</Button>
      </form>
    </Frame>
  );
}

/** Arrivée depuis le compagnon Windows sur un navigateur qui ne connaît pas encore ce serveur. */
export function Connect() {
  const { link, follow, start } = useSession();
  const { error, busy, onSubmit } = useSubmit(follow);
  return (
    <Frame title={t("Ouvrir Aira dans ce navigateur ?")} text={t("Ton compagnon Windows veut te connecter à ce serveur. Continue seulement si c'est bien le tien et si tu viens de cliquer dans le compagnon.")}>
      <form onSubmit={(e) => void onSubmit(e)} className="space-y-4">
        <p className="font-semibold break-all">{link?.server}</p>
        {error && <Notice tone="danger">{error}</Notice>}
        <Button type="submit" busy={busy} className="w-full">{t("Continuer")}</Button>
        <Button variant="ghost" className="w-full" onClick={() => void start()}>{t("Annuler")}</Button>
      </form>
    </Frame>
  );
}

export function Offline() {
  const { start, changeServer } = useSession();
  return (
    <Frame mood="desolee" title={t("Serveur injoignable")} text={t("{url} ne répond pas. Ta session est conservée et reprendra dès que le serveur sera accessible.", { url: serverUrl() })}>
      <div className="flex gap-2">
        <Button onClick={() => void start()}>{t("Réessayer")}</Button>
        <Button variant="outline" onClick={changeServer}>{t("Changer de serveur")}</Button>
      </div>
    </Frame>
  );
}

export function Login() {
  const { enter, changeServer } = useSession();
  const status = useQuery({ queryKey: ["auth-status", serverUrl()], queryFn: authStatus });
  const [wantsAccount, setWantsAccount] = useState(false);
  const [form, setForm] = useState({ email: "", password: "", display_name: "" });
  const creating = status.data?.first_run || (wantsAccount && status.data?.registration_open);
  const { error, busy, onSubmit } = useSubmit(async () =>
    enter(await (creating ? signIn("register", form) : signIn("login", { email: form.email, password: form.password }))),
  );
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  return (
    <Frame
      title={status.data?.first_run ? t("Créer le compte administrateur") : creating ? t("Créer un compte") : t("Se connecter")}
      text={status.data?.first_run ? t("Ce serveur n'a pas encore de compte. Le premier créé l'administre.") : undefined}
    >
      <Load query={status}>
        {(s) => (
          <form onSubmit={(e) => void onSubmit(e)} className="space-y-4">
            {creating && <Field label={t("Nom affiché")}><Input value={form.display_name} onChange={set("display_name")} autoComplete="name" maxLength={120} /></Field>}
            <Field label={t("Adresse e-mail")}><Input type="email" value={form.email} onChange={set("email")} autoComplete="username" required /></Field>
            <Field label={t("Mot de passe")} hint={creating ? t("Dix caractères au minimum.") : undefined}>
              <Input type="password" value={form.password} onChange={set("password")} autoComplete={creating ? "new-password" : "current-password"} minLength={creating ? 10 : undefined} required />
            </Field>
            {error && <Notice tone="danger">{error}</Notice>}
            <Button type="submit" busy={busy} className="w-full">{creating ? t("Créer le compte") : t("Se connecter")}</Button>
            {s.registration_open && !s.first_run && (
              <Button variant="ghost" className="w-full" onClick={() => setWantsAccount(!wantsAccount)}>
                {creating ? t("J'ai déjà un compte") : t("Créer un compte")}
              </Button>
            )}
          </form>
        )}
      </Load>
      <p className="mt-6 text-[13px] text-muted">
        {t("Serveur :")} <span className="break-all">{serverUrl()}</span>{" "}
        <button type="button" className="text-secondary underline underline-offset-3" onClick={changeServer}>{t("Changer")}</button>
      </p>
    </Frame>
  );
}
