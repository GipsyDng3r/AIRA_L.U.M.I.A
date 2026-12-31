/** Prépare une réponse écrite pour la voix : ni code, ni tableau, ni adresse, ni émoticône. */
export function speakable(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?(```|$)/g, "\n")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/^\s*\|.*$/gm, "")
    .replace(/^\s*([-*_]\s*){3,}$/gm, "")
    .replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*|__|~~|(?<!\p{L})[*_]|[*_](?!\p{L})/gu, "")
    .replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]/gu, "")
    .replace(/[ \t]+/g, " ")
    .trim();
}

const END = /[.!?…]+["»)]*(?=\s)|\n+/g;
const LONG = 500;

/** Découpe une réponse au fil de son arrivée, pour qu'Aira parle avant d'avoir fini d'écrire. */
export class Reader {
  private read = 0;
  private spoken = 0;
  private done = false;

  constructor(private readonly all: boolean) {}

  /** `text` est toujours la réponse entière reçue jusqu'ici. */
  feed(text: string, final = false): string[] {
    if (this.done) return [];
    let limit = text.length;
    if (!final) {
      // Un bloc de code ouvert attend sa fermeture ; sinon, on s'arrête à la dernière phrase finie.
      const fences = [...text.matchAll(/```/g)];
      const open = fences.length % 2 ? fences.at(-1)!.index : text.length;
      limit = this.read;
      for (const m of text.slice(0, open).matchAll(END)) {
        const end = m.index + m[0].length;
        if (end > limit && !/(^|\s)(\d+|M|Dr|env|p|ex)\.$/.test(text.slice(0, end))) limit = end;
      }
    }
    const ready = speakable(text.slice(this.read, limit));
    this.read = limit;
    this.done = final;
    const out: string[] = [];
    for (const part of ready.split(/\n+/)) {
      const line = part.trim();
      if (!/[\p{L}\p{N}]/u.test(line)) continue;
      if (!this.all && this.spoken > 0 && this.spoken + line.length > LONG) {
        this.done = true;
        out.push("Je t'ai mis la suite à l'écran.");
        break;
      }
      this.spoken += line.length;
      out.push(line);
    }
    return out;
  }
}
