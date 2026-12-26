import { base64ToBytes, bytesToBase64 } from "../../../packages/core/src/args.ts";
import { AkanNativeError, type Platform } from "../../../packages/core/src/index.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import type { NfcReason, RawRecord } from "../src/index.ts";
import type { WebNfcReader, WebNfcRecord, WebNfcWrite } from "../src/web.ts";
import { type TagDriver, type TagFailure, type TagForm, TagTask } from "./tagTask.ts";

export interface ScriptedTagOptions {
  form?: TagForm;
  /** Bytes, 137 as on an NTAG213. */
  capacity?: number;
  records?: RawRecord[];
  /** What the tag does with each write, in order; "takes" from then on. */
  writes?: ("takes" | "leaves" | "refuses")[];
  /** Data no reader can make sense of. */
  isDamaged?: boolean;
}

const bytesOf = (base64: string) => base64ToBytes(base64).length;
/** The bytes of an NDEF message: a short record has one byte for the length of its payload, a long one four. */
const sizeOf = (records: RawRecord[]) =>
  records.reduce((sum, { type, payload }) => {
    const length = bytesOf(payload);
    return sum + 2 + (length < 256 ? 1 : 4) + bytesOf(type) + length;
  }, 0);

export class ScriptedTag {
  readonly form: TagForm;
  readonly capacity: number;
  readonly isDamaged: boolean;
  records: RawRecord[];
  /** How often somebody began to write. */
  begun = 0;
  readonly #writes: NonNullable<ScriptedTagOptions["writes"]>;

  constructor({
    form = "writable",
    capacity = 137,
    records = [],
    writes = [],
    isDamaged = false,
  }: ScriptedTagOptions = {}) {
    this.form = form;
    this.capacity = capacity;
    this.records = records;
    this.isDamaged = isDamaged;
    this.#writes = writes;
  }

  take(records: RawRecord[]) {
    const does = this.#writes[this.begun++] ?? "takes";
    this.records = does === "takes" ? records : does === "leaves" ? [] : this.records;
    return does;
  }
}

/** The native side of the plugin in the mock host, with tags held to it by a script. */
export class ScriptedPhone {
  /** Whether the system's sheet, or the reader mode of Android, is there. */
  isReading = false;
  host!: MockHost;
  #task: TagTask | null = null;
  #tag: ScriptedTag | null = null;

  install(platform: Platform): MockHost {
    this.host = installMockHost({
      platform,
      plugins: {
        nfc: {
          methods: {
            getState: () => ({ state: "on" }),
            readTag: async (_args, _host, _scope, signal) => ({ records: await this.#run(null, signal) }),
            writeTag: async ({ records }: { records: RawRecord[] }, _host, _scope, signal) => {
              await this.#run(records, signal);
            },
          },
        },
      },
    });
    return this.host;
  }

  hold(...tags: ScriptedTag[]) {
    this.#tag = tags[0] ?? null;
    this.#task?.found(tags.length);
  }

  closeSheet() {
    this.#task?.ended({ code: "CANCELLED" });
  }

  waitOut() {
    this.#task?.ended({ code: "TIMEOUT" });
  }

  #run(writing: RawRecord[] | null, signal?: AbortSignal): Promise<RawRecord[]> {
    if (this.#task) throw new AkanNativeError("CANCELLED", "another tag is being read or written");
    const { promise, resolve, reject } = Promise.withResolvers<RawRecord[]>();
    const task: TagTask = new TagTask(this.#driver(writing, { resolve, reject }), writing && sizeOf(writing));
    this.#task = task;
    this.isReading = true;
    signal?.addEventListener("abort", () => task.ended({ code: "CANCELLED" }));
    return promise;
  }

  #driver(
    writing: RawRecord[] | null,
    page: { resolve: (records: RawRecord[]) => void; reject: (error: AkanNativeError) => void },
  ): TagDriver {
    return {
      again: () => (this.#tag = null),
      open: () => this.#task?.opened(this.#tag?.form ?? "none", this.#tag?.capacity ?? 0),
      read: () => (this.#tag?.isDamaged ? this.#task?.refused() : this.#task?.moved()),
      write: () => {
        const does = this.#tag?.take(writing ?? []);
        if (does === "leaves") this.#task?.lost();
        else if (does === "refuses") this.#task?.refused();
        else this.#task?.moved();
      },
      done: (failure: TagFailure | null) => {
        this.#task = null;
        this.isReading = false;
        if (!failure) return page.resolve(writing ? [] : (this.#tag?.records ?? []));
        const { code, reason } = failure;
        page.reject(new AkanNativeError(code, "scripted", reason ? { data: { reason } } : {}));
      },
    };
  }
}

const TEXT = new TextDecoder();
const same = (text: string) => bytesToBase64(new TextEncoder().encode(text));

/** What Chrome makes of a record before the page sees it: https://w3c.github.io/web-nfc/#dfn-parse-an-ndef-record */
const recordOf = ({ type, payload }: RawRecord): WebNfcRecord => {
  const [name, bytes] = [TEXT.decode(base64ToBytes(type)), base64ToBytes(payload)];
  const view = (from: number) => new DataView(bytes.slice(from).buffer);
  if (name === "T") {
    const [status = 0] = bytes;
    const start = 1 + (status & 0x3f);
    const encoding = status & 0x80 ? "utf-16be" : "utf-8";
    return { recordType: "text", lang: TEXT.decode(bytes.subarray(1, start)), encoding, data: view(start) };
  }
  //? The scripts of the browser use the prefixes "" and https:// alone.
  if (name === "U") {
    const url = (bytes[0] === 4 ? "https://" : "") + TEXT.decode(bytes.subarray(1));
    return { recordType: "url", data: new DataView(new TextEncoder().encode(url).buffer) };
  }
  if (name === "Sp") return { recordType: "smart-poster", data: view(0) };
  if (name.includes(":")) return { recordType: name, data: view(0) };
  return { recordType: "mime", mediaType: name, data: view(0) };
};

const rawOf = ({ recordType, mediaType = "", lang = "", data }: WebNfcWrite): RawRecord => {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const payload = (...first: number[]) => bytesToBase64(new Uint8Array([...first, ...bytes]));
  if (recordType === "url") return { format: 1, type: same("U"), payload: payload(0) };
  if (recordType === "mime") return { format: 2, type: same(mediaType), payload: payload() };
  return { format: 1, type: same("T"), payload: payload(lang.length, ...new TextEncoder().encode(lang)) };
};

const aborted = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));

const readerOf = (browser: ScriptedBrowser) =>
  class extends EventTarget implements WebNfcReader {
    async scan({ signal }: { signal: AbortSignal }) {
      if (browser.isDenied) throw new DOMException("NFC permission request denied.", "NotAllowedError");
      if (browser.isOff) throw new DOMException("NFC setting is disabled.", "NotReadableError");
      browser.readers.add(this);
      signal.addEventListener("abort", () => browser.readers.delete(this));
    }
    async write({ records }: { records: WebNfcWrite[] }, { signal }: { signal: AbortSignal }) {
      await Promise.race([browser.write(records.map(rawOf)), aborted(signal)]);
    }
  };

/** The same tags behind Chrome's `NDEFReader`. */
export class ScriptedBrowser {
  readers = new Set<EventTarget>();
  isOff = false;
  isDenied = false;
  #tag: ScriptedTag | null = null;
  #arrived = Promise.withResolvers<ScriptedTag>();

  hold(tag: ScriptedTag) {
    this.#tag = tag;
    this.#arrived.resolve(tag);
    for (const reader of this.readers) this.#tell(reader, tag);
  }

  #tell(reader: EventTarget, tag: ScriptedTag) {
    if (tag.form === "none" || tag.isDamaged) return reader.dispatchEvent(new Event("readingerror"));
    const message = { records: tag.records.map(recordOf) };
    return reader.dispatchEvent(Object.assign(new Event("reading"), { message }));
  }

  async write(records: RawRecord[]) {
    const tag = this.#tag ?? (await this.#arrived.promise);
    if (tag.form === "none") throw new DOMException("Tag is not supported.", "NotSupportedError");
    const fits = tag.form !== "readOnly" && sizeOf(records) <= tag.capacity;
    const does = fits ? tag.take(records) : "refuses";
    if (does === "leaves") {
      this.#tag = null;
      this.#arrived = Promise.withResolvers();
    }
    if (does !== "takes") throw new DOMException("Failed to write due to an IO error", "NetworkError");
  }

  readonly NDEFReader = readerOf(this);
}

export const reasonOf = (error: unknown): NfcReason | undefined =>
  error instanceof AkanNativeError ? (error.data as { reason?: NfcReason } | undefined)?.reason : undefined;
