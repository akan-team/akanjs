import { bytesToBase64 } from "../../../packages/core/src/args.ts";
import { errorName } from "../../../packages/core/src/errors.ts";
import { AkanNativeError, defineWebPlugin } from "../../../packages/core/src/index.ts";
import type { NfcApi, NfcReason, RawRecord } from "./index.ts";
import { FORMAT, fromRaw } from "./ndef.ts";

// Web NFC, which the DOM types of TypeScript do not have: https://w3c.github.io/web-nfc/
export interface WebNfcRecord {
  recordType: string;
  mediaType?: string | null;
  lang?: string | null;
  encoding?: string | null;
  data?: DataView | null;
}
export interface WebNfcWrite {
  recordType: string;
  mediaType?: string;
  lang?: string;
  data: string | Uint8Array;
}
export interface WebNfcReader extends EventTarget {
  scan(options: { signal: AbortSignal }): Promise<void>;
  write(message: { records: WebNfcWrite[] }, options: { signal: AbortSignal }): Promise<void>;
}
type WebNfc = new () => WebNfcReader;

const LIMIT_MS = 60_000;
const TRIES = 3;
let current: { ends: AbortSignal; over: Promise<void> } | null = null;

const nfc = () => (globalThis as { NDEFReader?: WebNfc }).NDEFReader;

const useless = (reason: NfcReason, message: string) => new AkanNativeError("NOT_FOUND", message, { data: { reason } });

/** The browser's radio for one tag, until it is done, the time is over or the page gives up. */
const withReader = async <T>(
  Reader: WebNfc,
  signal: AbortSignal | undefined,
  work: (reader: WebNfcReader, signal: AbortSignal) => Promise<T>,
): Promise<T> => {
  while (current?.ends.aborted) await current.over;
  if (current) throw new AkanNativeError("CANCELLED", "another tag is being read or written");
  const done = new AbortController();
  const ends = AbortSignal.any([done.signal, AbortSignal.timeout(LIMIT_MS), ...(signal ? [signal] : [])]);
  const { promise: over, resolve: leave } = Promise.withResolvers<void>();
  current = { ends, over };
  try {
    const reader = new Reader();
    await reader.scan({ signal: ends }).catch((error: unknown) => {
      throw errorName(error) === "NotReadableError" ? useless("off", "NFC is switched off") : error;
    });
    return await work(reader, ends);
  } catch (error) {
    throw ends.aborted ? ends.reason : error;
  } finally {
    current = null;
    done.abort();
    leave();
  }
};

const base64 = (text: string) => bytesToBase64(new TextEncoder().encode(text));
const NAMES: Record<string, { format: number; type: string }> = {
  empty: { format: FORMAT.empty, type: "" },
  unknown: { format: FORMAT.unknown, type: "" },
  "smart-poster": { format: FORMAT.wellKnown, type: "Sp" },
};

/** The browser has taken url and text records apart already: they are put together again, as a phone hands them over. */
const rawOf = ({ recordType, mediaType, lang, encoding, data }: WebNfcRecord): RawRecord => {
  const bytes = data ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array();
  const payload = (...first: number[]) => bytesToBase64(new Uint8Array([...first, ...bytes]));
  if (recordType === "url") return { format: FORMAT.wellKnown, type: base64("U"), payload: payload(0) };
  if (recordType === "absolute-url") return { format: FORMAT.absoluteUrl, type: bytesToBase64(bytes), payload: "" };
  if (recordType === "mime") return { format: FORMAT.mime, type: base64(mediaType ?? ""), payload: payload() };
  if (recordType === "text") {
    const language = new TextEncoder().encode(lang ?? "").subarray(0, 63);
    const status = language.length | (encoding?.startsWith("utf-16") ? 0x80 : 0);
    return { format: FORMAT.wellKnown, type: base64("T"), payload: payload(status, ...language) };
  }
  const { format, type } = NAMES[recordType] ?? { format: FORMAT.external, type: recordType };
  return { format, type: base64(type), payload: payload() };
};

const writeOf = (records: RawRecord[]): WebNfcWrite[] =>
  fromRaw(records).map((record) => {
    if (record.type === "url") return { recordType: "url", data: record.url };
    if (record.type === "text") return { recordType: "text", data: record.text, lang: record.language };
    if (record.type === "mime") return { recordType: "mime", mediaType: record.mime, data: record.data };
    return { recordType: record.name, data: record.data };
  });

const readWith =
  (Reader: WebNfc): NfcApi["readTag"] =>
  async (_options, ctx?: { signal?: AbortSignal }) =>
    await withReader(
      Reader,
      ctx?.signal,
      (reader, signal) =>
        new Promise((resolve, reject) => {
          signal.throwIfAborted();
          signal.addEventListener("abort", () => reject(signal.reason as Error));
          reader.addEventListener("reading", (event) => {
            const { message } = event as Event & { message: { records: WebNfcRecord[] } };
            resolve({ records: message.records.map(rawOf) });
          });
          reader.addEventListener("readingerror", () =>
            reject(useless("notNdef", "the tag holds no NDEF data, or moved away too early")),
          );
        }),
    );

const writeWith =
  (Reader: WebNfc): NfcApi["writeTag"] =>
  async ({ records }, ctx?: { signal?: AbortSignal }) =>
    await withReader(Reader, ctx?.signal, async (reader, signal) => {
      const message = { records: writeOf(records) };
      for (let left = TRIES; ; left--) {
        try {
          return await reader.write(message, { signal });
        } catch (error) {
          const name = errorName(error);
          // The radio answered scan() already, so this is about the tag.
          if (name === "NotSupportedError") throw useless("notNdef", "the tag takes no NDEF data");
          if (name !== "NetworkError") throw error;
          if (left === 1) throw useless("readOnly", "the tag is read-only, too small, or moved away too early");
        }
      }
    });

/** Absent where the browser has no Web NFC, so isSupported("readTag") is false there. */
const here = <T>(of: (Reader: WebNfc) => T): T | undefined => {
  const Reader = nfc();
  return Reader && of(Reader);
};

export const web = defineWebPlugin<NfcApi>({
  methods: {
    getState: async () => ({ state: nfc() ? "on" : "unsupported" }),
    get readTag() {
      return here(readWith);
    },
    get writeTag() {
      return here(writeWith);
    },
  },
});
