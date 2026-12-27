import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Kana, Logo } from "@/components/layout/Shell";
import { Button } from "@/components/ui/button";
import { Load, Notice } from "@/components/ui/display";
import { Field, Input } from "@/components/ui/form";
import { t } from "@/i18n";
import { authStatus, serverUrl, setServer, signIn } from "@/lib/api";
import { useSession } from "@/stores/session";

function Frame({ title, text, children }: { title: string; text?: string; children: ReactNode }) {
  return (
    <main className="speed-lines h-full overflow-y-auto safe-top safe-bottom">
      <div className="mx-auto flex min-h-full max-w-sm flex-col justify-center px-5 py-10">
        <div className="mb-6 flex items-center gap-3 font-display text-xl"><Logo className="size-9" /> NEXUS AI</div>
        <div className="panel panel-drop relative rounded-xl p-5 sm:p-6">
        <Kana className="absolute top-0 -right-16 hidden h-40 text-primary sm:block" />
        <h1 className="font-display text-2xl">{title}</h1>
        {text && <p className="mt-2 text-sm text-muted">{text}</p>}
        <div className="mt-6">{children}</div>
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
    <Frame title={t("Connecter ton serveur")} text={t("L'interface ne contient aucune donnée ni clé. Elle parle au serveur NEXUS AI que tu as installé.")}>
      <form onSubmit={(e) => void onSubmit(e)} className="space-y-4">
        <Field label={t("Adresse du serveur")} hint={t("Le guide docs/DEPLOYMENT.md explique comment l'installer.")}>
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://api.exemple.fr" inputMode="url" autoCapitalize="none" autoCorrect="off" required autoFocus />
        </Field>
        {error && <Notice tone="danger">{error}</Notice>}
        <Button type="submit" busy={busy} className="w-full">{t("Continuer")}</Button>
      </form>
    </Frame>
  );
}

export function Offline() {
  const { start, changeServer } = useSession();
  return (
    <Frame title={t("Serveur injoignable")} text={t("{url} ne répond pas. Ta session est conservée et reprendra dès que le serveur sera accessible.", { url: serverUrl() })}>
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
