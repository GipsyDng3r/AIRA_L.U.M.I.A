/** Voix en ligne : ce qui se décide sans réseau. */
export interface Line {
  text: string;
  /** Conversation d'où vient le texte : le serveur vérifie sa confidentialité. */
  conversation?: string;
  /** Ne doit pas être lue par une voix en ligne. */
  atHome?: boolean;
}

const LONGEST = 400;

/** Retire de la file les phrases à lire ensemble. La version gratuite accepte 20 demandes par minute. */
export function gather(waiting: Line[]): Line {
  const line = { ...waiting.shift()! };
  while (!line.atHome && waiting[0] && !waiting[0].atHome && waiting[0].conversation === line.conversation && line.text.length + waiting[0].text.length < LONGEST) {
    line.text += `${/[.!?…:;,]["»)]*$/.test(line.text) ? "" : "."} ${waiting.shift()!.text}`;
  }
  return line;
}

/** Son brut, 16 bits petit-boutiste, en échantillons entre -1 et 1. */
export function samplesOf(data: Uint8Array): Float32Array {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return Float32Array.from({ length: data.byteLength >> 1 }, (_, i) => view.getInt16(i * 2, true) / 32768);
}
