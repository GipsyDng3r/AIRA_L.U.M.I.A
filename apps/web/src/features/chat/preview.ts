/** Ce qui peut s'afficher en aperçu, et la préparation du contenu avant son envoi au cadre isolé. */
import { createContext } from "react";
import type { Attachment } from "@/lib/types";

/** Nom réservé au bloc de code affiché depuis une réponse. */
export const BLOCK = ":bloc";
export const isPage = (name: string) => /\.(html?|svg)$/i.test(name);
export const pages = (files: Attachment[]) => files.filter((f) => isPage(f.name));

/** Ouvre l'aperçu depuis une réponse. Absent hors d'une conversation. */
export const PreviewContext = createContext<{ open: (name: string) => void; openBlock: (source: string) => void } | null>(null);

/**
 * Exécuté avant la page. Dans un cadre isolé, le stockage du navigateur et alert() sont interdits : des équivalents en
 * mémoire évitent qu'un prototype ordinaire ne s'arrête. Les erreurs remontent à Aira, qui propose de les corriger.
 */
const PRELUDE = `<script>(()=>{
const send=(m)=>parent.postMessage({oria:"erreur",message:String(m).slice(0,400)},"*");
addEventListener("error",(e)=>{const t=e.target;if(e.message)send(e.message+(e.lineno?" (ligne "+e.lineno+")":""));else if(t&&t.tagName==="SCRIPT")send("Script non chargé : "+t.src)},true);
addEventListener("unhandledrejection",(e)=>send(e.reason&&e.reason.message||e.reason));
const store=()=>{const m=new Map();return{getItem:(k)=>m.has(k+"")?m.get(k+""):null,setItem:(k,v)=>void m.set(k+"",v+""),removeItem:(k)=>void m.delete(k+""),clear:()=>m.clear(),key:(i)=>[...m.keys()][i]??null,get length(){return m.size}}};
for(const n of["localStorage","sessionStorage"])Object.defineProperty(window,n,{value:store(),configurable:true});
window.alert=(m)=>{const d=document.createElement("dialog"),p=document.createElement("p"),b=document.createElement("button");p.textContent=m;b.textContent="OK";b.onclick=()=>d.remove();d.append(p,b);document.body.append(d);d.showModal()};
addEventListener("click",(e)=>{const a=e.target.closest&&e.target.closest("a[href]");if(a&&!/^(#|javascript:)/.test(a.getAttribute("href")))e.preventDefault()});
})()</script>`.replaceAll("\n", "");

export function prepare(name: string, source: string): string {
  if (/\.svg$/i.test(name) || /^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(source))
    return `<!doctype html><meta charset="utf-8"><style>body{margin:0;min-height:100vh;display:grid;place-items:center}svg{max-width:100%;max-height:100vh}</style>${source.replace(/^\s*<\?xml[^>]*>/, "")}`;
  // Avant tout script de la page, mais après le doctype, dont dépend le mode de rendu.
  const at = [/<head[^>]*>/i, /<html[^>]*>/i, /<!doctype[^>]*>/i].map((r) => r.exec(source)).find(Boolean);
  if (!at) return `<!doctype html>${PRELUDE}${source}`;
  const end = at.index + at[0].length;
  return source.slice(0, end) + PRELUDE + source.slice(end);
}
