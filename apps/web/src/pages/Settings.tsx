import { Download, LogOut } from "lucide-react";
import { useState } from "react";
import { Page } from "@/components/layout/Shell";
import { Button } from "@/components/ui/button";
import { Badge, Load, Section } from "@/components/ui/display";
import { Field, Input, Select, SwitchRow } from "@/components/ui/form";
import { Dialog } from "@/components/ui/overlay";
import { GoogleAccount } from "@/features/GoogleAccount";
import { t, when } from "@/i18n";
import { api, serverUrl } from "@/lib/api";
import { useAct, useGet } from "@/lib/hooks";
import { modes, privacies, strategies } from "@/lib/labels";
import { requestNotifications, saveJson } from "@/lib/platform";
import type { PrivacyStatus, User, UserSettings } from "@/lib/types";
import { useSession } from "@/stores/session";
import { useUi, type Theme } from "@/stores/ui";

interface Session {
  id: string;
  device: string;
  created_at: string;
  last_used_at: string;
  current: boolean;
}
interface Audit {
  id: string;
  action: string;
  target: string;
  outcome: string;
  created_at: string;
}

function Account({ user }: { user: User }) {
  const setUser = useSession((s) => s.setUser);
  const [name, setName] = useState(user.display_name);
  const [city, setCity] = useState(user.settings.city);
  const settle = useAct(async () => setUser(await api.patch<User>("/me", { city: city.trim() })), [], t("Ville enregistrée."));
  const [passwords, setPasswords] = useState({ current_password: "", new_password: "" });
  const rename = useAct(async () => setUser(await api.patch<User>("/me", { display_name: name.trim() })), [], t("Nom enregistré."));
  const change = useAct(() => api.post("/me/password", passwords), ["sessions"], t("Mot de passe modifié. Tes autres appareils ont été déconnectés."));
  return (
    <Section title={t("Compte")} description={user.email}>
      <form className="flex items-end gap-2" onSubmit={(e) => {
        e.preventDefault();
        rename.mutate();
      }}>
        <div className="flex-1"><Field label={t("Nom affiché")}><Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></Field></div>
        <Button type="submit" variant="outline" busy={rename.isPending} disabled={name.trim() === user.display_name}>{t("Enregistrer")}</Button>
      </form>
      <form className="mt-4 flex items-end gap-2" onSubmit={(e) => {
        e.preventDefault();
        settle.mutate();
      }}>
        <div className="flex-1"><Field label={t("Ta ville, pour la météo")}><Input value={city} maxLength={120} placeholder={t("Par exemple : Lyon")} onChange={(e) => setCity(e.target.value)} /></Field></div>
        <Button type="submit" variant="outline" busy={settle.isPending} disabled={city.trim() === user.settings.city}>{t("Enregistrer")}</Button>
      </form>
      <details className="mt-5">
        <summary className="text-sm font-medium">{t("Changer le mot de passe")}</summary>
        <form className="mt-3 space-y-3" onSubmit={(e) => {
          e.preventDefault();
          change.mutate(undefined, { onSuccess: () => setPasswords({ current_password: "", new_password: "" }) });
        }}>
          <Field label={t("Mot de passe actuel")}><Input type="password" autoComplete="current-password" required value={passwords.current_password} onChange={(e) => setPasswords({ ...passwords, current_password: e.target.value })} /></Field>
          <Field label={t("Nouveau mot de passe")} hint={t("Dix caractères au minimum.")}><Input type="password" autoComplete="new-password" required minLength={10} value={passwords.new_password} onChange={(e) => setPasswords({ ...passwords, new_password: e.target.value })} /></Field>
          <Button type="submit" variant="outline" busy={change.isPending}>{t("Changer le mot de passe")}</Button>
        </form>
      </details>
    </Section>
  );
}

function Sessions() {
  const sessions = useGet<Session[]>(["sessions"], "/auth/sessions");
  const close = useAct((id: string) => api.delete(`/auth/sessions/${id}`), ["sessions"], t("Appareil déconnecté."));
  return (
    <Section title={t("Appareils connectés")}>
      <Load query={sessions}>
        {(list) => (
          <ul className="divide-y divide-border">
            {list.map((s) => (
              <li key={s.id} className="flex items-center gap-3 py-2.5 text-sm">
                <span className="min-w-0 flex-1"><span className="block truncate font-medium">{s.device || t("Appareil inconnu")}</span><span className="text-[13px] text-muted">{t("Actif {x}", { x: when(s.last_used_at) })}</span></span>
                {s.current ? <Badge tone="primary">{t("Cet appareil")}</Badge> : <Button size="sm" variant="outline" onClick={() => close.mutate(s.id)}><LogOut />{t("Déconnecter")}</Button>}
              </li>
            ))}
          </ul>
        )}
      </Load>
    </Section>
  );
}

function Users({ me }: { me: User }) {
  const users = useGet<User[]>(["users"], "/users");
  const patch = useAct(({ id, ...body }: Partial<User> & { id: string }) => api.patch(`/users/${id}`, body), ["users"]);
  return (
    <Section title={t("Comptes de ce serveur")} description={t("Pour ouvrir les inscriptions, règle ALLOW_REGISTRATION dans le fichier .env du serveur.")}>
      <Load query={users}>
        {(list) => (
          <ul className="divide-y divide-border">
            {list.map((u) => (
              <li key={u.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
                <span className="min-w-0 flex-1 basis-48 truncate">{u.display_name || u.email} <span className="text-muted">{u.display_name && u.email}</span></span>
                {u.id === me.id ? <Badge>{t("Toi")}</Badge> : (
                  <>
                    <Select className="w-44" aria-label={t("Rôle de {name}", { name: u.email })} value={u.role} onChange={(e) => patch.mutate({ id: u.id, role: e.target.value as User["role"] })}>
                      <option value="user">{t("Utilisateur")}</option>
                      <option value="admin">{t("Administrateur")}</option>
                    </Select>
                    <Button size="sm" variant="outline" onClick={() => patch.mutate({ id: u.id, is_active: !u.is_active })}>{u.is_active ? t("Suspendre") : t("Réactiver")}</Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </Load>
    </Section>
  );
}

function DeleteAccount() {
  const leave = useSession((s) => s.leave);
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const remove = useAct(() => api.post("/me/delete", { password }), []);
  return (
    <>
      <Button size="sm" variant="danger" onClick={() => setOpen(true)}>{t("Supprimer mon compte")}</Button>
      <Dialog open={open} onOpenChange={setOpen} title={t("Supprimer ton compte ?")} description={t("Conversations, souvenirs, documents, missions et coûts sont effacés du serveur. Cette action est définitive.")} footer={<Button type="submit" form="delete-account" variant="danger" busy={remove.isPending} disabled={!password}>{t("Supprimer définitivement")}</Button>}>
        <form id="delete-account" onSubmit={(e) => {
          e.preventDefault();
          remove.mutate(undefined, { onSuccess: () => void leave() });
        }}>
          <Field label={t("Mot de passe")}><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        </form>
      </Dialog>
    </>
  );
}

function AuditLog() {
  const audit = useGet<Audit[]>(["audit"], "/audit?limit=50");
  return (
    <Load query={audit}>
      {(list) => (
        <ul className="max-h-80 space-y-1 overflow-y-auto text-sm">
          {list.map((a) => <li key={a.id} className="flex flex-wrap gap-x-3"><span className="w-32 shrink-0 text-muted">{when(a.created_at)}</span><span className="min-w-0 break-words">{[a.action.replaceAll("_", " "), a.target].filter(Boolean).join(" : ")}</span></li>)}
        </ul>
      )}
    </Load>
  );
}

export default function Settings() {
  const { user, setUser, changeServer } = useSession();
  const { theme, setTheme, toast } = useUi();
  const privacy = useGet<PrivacyStatus>(["privacy"], "/privacy/status");
  const [journal, setJournal] = useState(false);
  const save = useAct(async (p: Partial<UserSettings>) => setUser(await api.patch<User>("/me", p)), ["memories"]);
  const exportAll = useAct(async () => saveJson("aira-export.json", await api.get("/me/export")), []);
  const u = user!;
  const s = u.settings;
  const setNotifications = async (on: boolean) => {
    if (on && !(await requestNotifications())) return toast(t("Le système refuse les notifications. Autorise-les dans ses réglages, puis réessaie."), "error");
    save.mutate({ notifications: on });
  };
  return (
    <Page title={t("Paramètres")}>
      <Section title={t("Apparence")}>
        <Field label={t("Thème")}>
          <Select value={theme} onChange={(e) => setTheme(e.target.value as Theme)}>
            <option value="dark">{t("Sombre")}</option>
            <option value="light">{t("Clair")}</option>
            <option value="system">{t("Comme le système")}</option>
          </Select>
        </Field>
      </Section>
      <Section title={t("Nouvelles conversations")} description={t("Réglages de départ, modifiables dans chaque conversation.")}>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t("Confidentialité")}><Select value={s.default_privacy} onChange={(e) => save.mutate({ default_privacy: e.target.value as UserSettings["default_privacy"] })}>{privacies.map((x) => <option key={x.id} value={x.id} disabled={x.id === "local" && !privacy.data?.local.ready}>{x.label}</option>)}</Select></Field>
          <Field label={t("Mode")}><Select value={s.default_mode} onChange={(e) => save.mutate({ default_mode: e.target.value as UserSettings["default_mode"] })}>{modes.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</Select></Field>
          <Field label={t("Stratégie de coût")}><Select value={s.default_strategy} onChange={(e) => save.mutate({ default_strategy: e.target.value as UserSettings["default_strategy"] })}>{strategies.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</Select></Field>
        </div>
      </Section>
      <Section title={t("Mémoire et données")}>
        <div className="divide-y divide-border">
          <SwitchRow label={t("Utiliser ma mémoire")} hint={t("Les souvenirs utiles à la question sont transmis au modèle.")} checked={s.use_memory} onCheckedChange={(use_memory) => save.mutate({ use_memory })} />
          <SwitchRow label={t("Envoyer aussi les souvenirs sensibles")} hint={t("Aux modèles externes. Désactivé, ils ne servent qu'en mode 100 % local.")} checked={s.share_sensitive_memories} onCheckedChange={(share_sensitive_memories) => save.mutate({ share_sensitive_memories })} />
          <div className="py-3">
            <Field label={t("Après une conversation")}>
              <Select value={s.auto_memory} onChange={(e) => save.mutate({ auto_memory: e.target.value as UserSettings["auto_memory"] })}>
                <option value="off">{t("Ne rien retenir")}</option>
                <option value="suggest">{t("Proposer des souvenirs à valider")}</option>
                <option value="auto">{t("Retenir automatiquement")}</option>
              </Select>
            </Field>
          </div>
          <div className="py-3">
            <Field label={t("Durée de conservation des conversations")}>
              <Select value={s.retention_days} onChange={(e) => save.mutate({ retention_days: Number(e.target.value) })}>
                {[...new Set([0, 30, 90, 365, s.retention_days])].map((n) => <option key={n} value={n}>{n ? t("{n} jours", { n }) : t("Sans limite")}</option>)}
              </Select>
            </Field>
          </div>
        </div>
        <p className="mt-2 text-[13px] text-muted">
          {privacy.data?.observability ? t("L'observabilité est active sur ce serveur : elle reçoit durées, modèles et coûts, jamais le contenu de tes messages.") : t("Aucun service d'observabilité n'est connecté à ce serveur.")}
        </p>
      </Section>
      <Section title={t("Notifications")}>
        <SwitchRow label={t("Prévenir des missions et du budget")} hint={t("Fonctionne tant que l'application est ouverte ou en arrière-plan récent. Il n'y a pas encore de notification quand elle est fermée.")} checked={s.notifications} onCheckedChange={(v) => void setNotifications(v)} />
      </Section>
      <GoogleAccount />
      <Account user={u} />
      <Sessions />
      {u.role === "admin" && <Users me={u} />}
      <Section title={t("Journal de sécurité")} description={t("Connexions, changements de clés, permissions et validations. Jamais le contenu des conversations.")} action={<Button size="sm" variant="outline" onClick={() => setJournal(!journal)}>{journal ? t("Masquer") : t("Afficher")}</Button>}>{journal && <AuditLog />}</Section>
      <Section title={t("Serveur")} description={serverUrl()} action={<Button size="sm" variant="outline" onClick={changeServer}>{t("Changer de serveur")}</Button>}>
        <p className="text-[13px] text-muted">AIRA L.U.M.I.A {__APP_VERSION__}</p>
      </Section>
      <Section title={t("Mes données")}>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" busy={exportAll.isPending} onClick={() => exportAll.mutate()}><Download />{t("Tout exporter")}</Button>
          <DeleteAccount />
        </div>
      </Section>
    </Page>
  );
}
