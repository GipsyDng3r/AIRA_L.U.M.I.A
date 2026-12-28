import { Check, Copy, Play } from "lucide-react";
import { memo, useContext, useRef, useState, type ComponentProps } from "react";
import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import { IconButton } from "@/components/ui/button";
import { t } from "@/i18n";
import { toastError } from "@/stores/ui";
import { PreviewContext } from "./preview";

export function CopyButton({ text }: { text: () => string }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text());
      setDone(true);
      setTimeout(() => setDone(false), 1500);
    } catch {
      toastError(new Error(t("La copie a été refusée par le système.")));
    }
  };
  return <IconButton label={done ? t("Copié") : t("Copier")} onClick={() => void copy()}>{done ? <Check /> : <Copy />}</IconButton>;
}

function CodeBlock({ children }: ComponentProps<"pre">) {
  const ref = useRef<HTMLPreElement>(null);
  const preview = useContext(PreviewContext);
  const language = (children as { props?: { className?: string } } | undefined)?.props?.className?.match(/language-(\S+)/)?.[1];
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-raised/60">
      <div className="flex items-center justify-between border-b border-border pl-4 text-xs text-muted">
        {language ?? t("texte")}
        <span className="flex">
          {preview && /^(html|svg|xml)$/.test(language ?? "") && <IconButton label={t("Voir le résultat")} onClick={() => preview.openBlock(ref.current?.innerText ?? "")}><Play /></IconButton>}
          <CopyButton text={() => ref.current?.innerText ?? ""} />
        </span>
      </div>
      <pre ref={ref}>{children}</pre>
    </div>
  );
}

/** Le HTML contenu dans une réponse n'est jamais interprété ; les images distantes, traceurs possibles, deviennent des liens. */
export const Markdown = memo(function Markdown({ children }: { children: string }) {
  return (
    <div className="prose-chat">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: false }]]}
        components={{
          pre: CodeBlock,
          a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>,
          img: ({ src, alt }) => <a href={typeof src === "string" ? src : undefined} target="_blank" rel="noopener noreferrer">{alt || t("Image")}</a>,
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
});
