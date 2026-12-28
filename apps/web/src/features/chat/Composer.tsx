import { ArrowUp, Camera, Mic, Paperclip, Square, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, IconButton } from "@/components/ui/button";
import { t } from "@/i18n";
import { dictate, dictationSupported, isNative } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { toastError } from "@/stores/ui";
import { FileChip } from "./MessageView";

interface Props {
  /** Début de demande proposé sur l'accueil : le curseur se place à la suite. */
  initial?: string;
  running: boolean;
  localOnly: boolean;
  maxFiles: number;
  onSend: (text: string, files: File[]) => Promise<boolean>;
  onStop: () => void;
  children: ReactNode;
}

export function Composer({ initial = "", running, localOnly, maxFiles, onSend, onStop, children }: Props) {
  const [text, setText] = useState(initial);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [stopDictation, setStopDictation] = useState<(() => void) | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);
  useEffect(() => {
    if (!initial) return;
    area.current?.focus();
    area.current?.setSelectionRange(initial.length, initial.length);
  }, [initial]);
  useEffect(() => () => stopDictation?.(), [stopDictation]);

  const add = (list: Iterable<File>) => {
    const next = [...files, ...list];
    if (next.length > maxFiles) toastError(new Error(t("{n} fichiers au maximum par message.", { n: maxFiles })));
    setFiles(next.slice(0, maxFiles));
  };
  const submit = async () => {
    const content = text.trim();
    if (!content || running || busy) return;
    stopDictation?.();
    setBusy(true);
    // Le texte est vidé tout de suite, puis rendu si l'envoi n'a pas pu commencer.
    setText("");
    setFiles([]);
    if (!(await onSend(content, files))) {
      setText(content);
      setFiles(files);
    }
    setBusy(false);
  };
  const toggleDictation = async () => {
    if (stopDictation) return stopDictation();
    const before = text ? `${text.trimEnd()} ` : "";
    try {
      const stop = await dictate(
        (heard) => setText(before + heard),
        (error) => {
          setStopDictation(null);
          if (error) toastError(new Error(error));
        },
      );
      setStopDictation(() => stop);
    } catch (e) {
      toastError(e);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        add(e.dataTransfer.files);
      }}
      className="glass rounded-2xl transition-colors focus-within:border-primary"
    >
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2 px-3 pt-3">
          {files.map((f, i) => (
            <li key={i} className="max-w-full">
              <FileChip name={f.name}>
                <IconButton label={t("Retirer {name}", { name: f.name })} className="-my-1.5 -mr-2 size-7" onClick={() => setFiles(files.filter((_, j) => j !== i))}><X /></IconButton>
              </FileChip>
            </li>
          ))}
        </ul>
      )}
      <textarea
        ref={area}
        rows={1}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => {
          if (e.clipboardData.files.length) add(e.clipboardData.files);
        }}
        onKeyDown={(e) => {
          const physical = window.matchMedia("(pointer: fine)").matches;
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && physical) {
            e.preventDefault();
            void submit();
          }
        }}
        placeholder={t("Écris ta demande")}
        aria-label={t("Ta demande")}
        className="block max-h-55 w-full resize-none bg-transparent px-5 pt-4 pb-2 text-base leading-relaxed outline-none placeholder:text-muted/80 focus-visible:outline-none sm:text-[15px]"
      />
      <div className="flex flex-wrap items-center gap-1 px-2.5 pb-2.5">
        <input ref={picker} type="file" multiple hidden onChange={(e) => {
          add(e.target.files ?? []);
          e.target.value = "";
        }} />
        <IconButton label={t("Joindre des fichiers")} onClick={() => picker.current?.click()}><Paperclip /></IconButton>
        {isNative && (
          <>
            <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => {
              add(e.target.files ?? []);
              e.target.value = "";
            }} />
            <IconButton label={t("Prendre une photo")} onClick={() => camera.current?.click()}><Camera /></IconButton>
          </>
        )}
        <div className="order-first flex basis-full items-center overflow-x-auto [scrollbar-width:none] sm:order-none sm:min-w-0 sm:flex-1 sm:basis-0">{children}</div>
        <span className="flex-1 sm:hidden" />
        {dictationSupported() && (
          <IconButton
            // Le navigateur et Android peuvent confier l'audio à un service externe : incompatible avec le mode local.
            label={localOnly ? t("Dictée indisponible en mode 100 % local : l'audio pourrait quitter l'appareil") : stopDictation ? t("Arrêter la dictée") : t("Dicter")}
            aria-pressed={!!stopDictation}
            disabled={localOnly}
            className={cn(stopDictation && "bg-danger/15 text-danger")}
            onClick={() => void toggleDictation()}
          >
            <Mic />
          </IconButton>
        )}
        {running ? (
          <Button size="icon-sm" variant="outline" aria-label={t("Arrêter la réponse")} title={t("Arrêter la réponse")} onClick={onStop}><Square className="fill-current" /></Button>
        ) : (
          <Button type="submit" size="icon-sm" aria-label={t("Envoyer")} title={t("Envoyer")} busy={busy} disabled={!text.trim()}>{!busy && <ArrowUp />}</Button>
        )}
      </div>
    </form>
  );
}
