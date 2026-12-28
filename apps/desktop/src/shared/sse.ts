export interface SseEvent {
  event: string;
  data: unknown;
}

/** Découpe un flux SSE, y compris quand un événement arrive en plusieurs morceaux. */
export async function* parseSse(body: AsyncIterable<Uint8Array>): AsyncGenerator<SseEvent> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let end: number;
    while ((end = buffer.indexOf("\n\n")) >= 0) {
      const fields: Record<string, string> = {};
      for (const line of buffer.slice(0, end).split("\n")) {
        const i = line.indexOf(": ");
        if (i > 0) fields[line.slice(0, i)] = line.slice(i + 2);
      }
      buffer = buffer.slice(end + 2);
      if (fields.event && fields.data) yield { event: fields.event, data: JSON.parse(fields.data) };
    }
  }
}
