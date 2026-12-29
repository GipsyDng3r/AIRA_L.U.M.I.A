import { Copy, ExternalLink, Unlink } from "lucide-react";
import { useState } from "react";
import { Button, IconButton } from "@/components/ui/button";
import { Badge, Load, Notice, Section } from "@/components/ui/display";
import { Field, Input } from "@/components/ui/form";
import { Confirm, Dialog } from "@/components/ui/overlay";
import { t } from "@/i18n";
import { api } from "@/lib/api";
import { useAct, useGet } from "@/lib/hooks";
import { useUi } from "@/stores/ui";

interface State {
  project: boolean;
  linked: boolean;
  email: string;
  mail: boolean;
  agenda: boolean;
  gemini: boolean;
  redirect_uri: string;
}

const GUIDE = "https://github.com/GipsyDng3r/AIRA_L.U.M.I.A/blob/main/docs/GOOGLE.md";
const GOOGLE_PAGE = "https://accounts.google.com/";

/** Google n'accepte ni adresse IP, ni nom purement local. */
const reachable = (uri: string) => /^http:\/\/localhost[:/]/.test(uri) || /^https:\/\/[^/:]*\.[a-z]{2,}[:/]/i.test(uri);

function Project({ uri, onClose }: { uri: string; onClose: () => void }) {
  const [client_id, setId] = useState("");
  const [client_secret, setSecret] = useState("");
  const save = useAct(() => api.put("/google/project", { client_id: client_id.trim(), client_secret: client_secret.trim() }), ["google"]);
  const copy = async () => {
    await navigator.clipboard.writeText(uri);
    useUi.getState().toast(t("Adresse copiée."), "good");
  };
  return (
    <Dialog open onOpenChange={onClose} title={t("Ton projet Google")} description={t("Il t'appartient : aucun service intermédiaire ne voit tes mails. Le code secret est chiffré sur ton serveur et n'est jamais renvoyé à l'interface.")} footer={<Button type="submit" form="google" busy={save.isPending} disabled={!client_id.trim().endsWith(".apps.googleusercontent.com") || client_secret.trim().length < 8}>{t("Enregistrer")}</Button>}>
      <form id="google" className="space-y-4" onSubmit={(e) => {
        e.preventDefault();
        save.mutate(undefined, { onSuccess: onClose });
      }}>
        <a href={GUIDE} target="_blank" rel="noopener noreferrer" className="inline-block text-sm text-secondary underline underline-offset-3">{t("Suivre les étapes chez Google, une par une")}</a>
        {!reachable(uri) && <Notice tone="warn">{t("Google refuse cette adresse. Ouvre Aira par son adresse en https, puis reviens ici.")}</Notice>}
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1"><Field label={t("Adresse de retour à donner à Google")}><Input readOnly value={uri} onFocus={(e) => e.target.select()} /></Field></div>
          <IconButton label={t("Copier l'adresse")} type="button" onClick={() => void copy()}><Copy /></IconButton>
        </div>
        <Field label={t("ID client")} hint={t("Il finit par .apps.googleusercontent.com")}><Input value={client_id} onChange={(e) => setId(e.target.value)} autoComplete="off" /></Field>
        <Field label={t("Code secret du client")}><Input type="password" value={client_secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" /></Field>
      </form>
    </Dialog>
  );
}

export function GoogleAccount() {
  const state = useGet<State>(["google"], "/google");
  const [editing, setEditing] = useState(false);
  const [page, setPage] = useState("");
  const link = useAct(async () => {
    const { url } = await api.post<{ url: string }>("/google/link");
    if (!url.startsWith(GOOGLE_PAGE)) throw new Error(t("Le serveur a renvoyé une adresse inattendue."));
    setPage(url);
  }, []);
  const remove = useAct(() => api.delete("/google"), ["google"], t("Compte Google retiré."));
  return (
    <Section title={t("Mails et agenda Google")} description={t("Aira lit Gmail et Google Agenda quand ta question en dépend. Elle ne peut ni envoyer, ni modifier, ni supprimer. Leur contenu ne va qu'à Gemini, directement chez Google.")}>
      <Load query={state}>
        {(s) => (
          <div className="space-y-3">
            {s.linked ? (
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <Badge tone="good">{t("Relié")}</Badge>
                {s.email && <span className="font-medium">{s.email}</span>}
                <span className="text-muted">{s.mail && s.agenda ? t("Mails et agenda") : s.mail ? t("Mails seulement") : t("Agenda seulement")}</span>
              </p>
            ) : <p className="text-sm text-muted">{s.project ? t("Projet enregistré. Il reste à donner ton accord chez Google.") : t("Aucun compte relié.")}</p>}
            {!s.gemini && <Notice tone="warn">{t("Ajoute une clé Google Gemini dans « Modèles IA » : sans elle, Aira ne lit ni mails ni agenda.")}</Notice>}
            <div className="flex flex-wrap gap-2">
              {s.project && (page ? (
                <Button size="sm" asChild><a href={page} target="_blank" rel="noopener noreferrer" onClick={() => setPage("")}><ExternalLink />{t("Continuer chez Google")}</a></Button>
              ) : <Button size="sm" variant={s.linked ? "outline" : "primary"} busy={link.isPending} onClick={() => link.mutate()}>{s.linked ? t("Relier à nouveau") : t("Relier mon compte")}</Button>)}
              <Button size="sm" variant={s.project ? "outline" : "primary"} onClick={() => setEditing(true)}>{s.project ? t("Changer de projet Google") : t("Commencer")}</Button>
              {s.project && (
                <Confirm title={t("Retirer ton compte Google ?")} description={t("L'accès est annulé chez Google et le projet est oublié. Les conversations déjà tenues restent.")} action={t("Retirer")} onConfirm={() => remove.mutateAsync()}>
                  <IconButton label={t("Retirer mon compte Google")}><Unlink /></IconButton>
                </Confirm>
              )}
            </div>
            {editing && <Project uri={s.redirect_uri} onClose={() => setEditing(false)} />}
          </div>
        )}
      </Load>
    </Section>
  );
}
