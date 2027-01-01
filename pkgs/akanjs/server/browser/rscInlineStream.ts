import { type FlightRowPass, flightRowPassOf, flightRowsEndWatcher } from "../shared/flightRowReader";

type InlineRscChunk = [1, string] | [3, string];

declare global {
  var __RSC_CHUNKS__: InlineRscChunk[] | undefined;
  var __RSC_CLOSED__: boolean | undefined;
  var __RSC_PUSH__: ((type: InlineRscChunk[0], data: string) => void) | undefined;
  var __RSC_CLOSE__: (() => void) | undefined;
  /** Takes over from the document's inline script a redirect the page raised after its first HTML was sent. */
  var __AKAN_LATE_REDIRECT__: ((method: "assign" | "replace", location: string) => void) | undefined;
}

function decodeInlineRscChunk([type, data]: InlineRscChunk): Uint8Array {
  if (type === 1) return new TextEncoder().encode(data);
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function createInitialRscStream(heard?: () => void): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const queued = globalThis.__RSC_CHUNKS__ ?? [];
      for (const chunk of queued) controller.enqueue(decodeInlineRscChunk(chunk));
      globalThis.__RSC_CHUNKS__ = [];

      if (globalThis.__RSC_CLOSED__) {
        controller.close();
        return;
      }

      globalThis.__RSC_PUSH__ = (type, data) => {
        heard?.();
        controller.enqueue(decodeInlineRscChunk([type, data]));
      };
      globalThis.__RSC_CLOSE__ = () => {
        globalThis.__RSC_CLOSED__ = true;
        controller.close();
      };
    },
  });
}

/** The document's own Flight rows, which keep coming while the page is live, and the end of them. */
export function readInitialRsc(heard?: () => void): { rows: FlightRowPass; streamed: Promise<void> } {
  let end: () => void = () => undefined;
  const streamed = new Promise<void>((resolve) => {
    end = resolve;
  });
  return { rows: flightRowPassOf(createInitialRscStream(heard), flightRowsEndWatcher(end)), streamed };
}

//? Firefox ends a document that is still arriving as soon as the page starts to leave it, and React then reports each
//? boundary it was waiting for as one the server failed to finish.
export const isDocumentCutShort = (): boolean => !globalThis.__RSC_CLOSED__ && document.readyState !== "loading";
