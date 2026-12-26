import { type CallOptions, definePlugin, type Plugin } from "../../../packages/core/src/index.ts";
import { fromRaw, toRaw } from "./ndef.ts";
import { web } from "./web.ts";

/** "off": switched off in Android's settings. "unsupported": an iPad, a desktop, a browser other than Chrome on Android. */
export type NfcState = "on" | "off" | "unsupported";

/** What a tag can be given. `language` is a tag as in "ko", the page's own when left out. */
export type WritableRecord =
  | { type: "url"; url: string }
  | { type: "text"; text: string; language?: string }
  | { type: "mime"; mime: string; data: Uint8Array };

/** What a tag holds. "other" is any further kind, under the name the tag gives it, as in "example.com:shelf". */
export type NfcRecord = WritableRecord | { type: "other"; name: string; data: Uint8Array };

/** One NDEF record as it crosses the bridge: the type name format (0 to 5), and the type and payload in base64. */
export interface RawRecord {
  format: number;
  type: string;
  payload: string;
}

export interface ReadTagOptions {
  /** What to hold the phone to. In the system's sheet on iOS, in a dialog with a Cancel button on Android. */
  message?: string;
}

export interface WriteTagOptions extends ReadTagOptions {
  /** Takes the place of everything on the tag. */
  records: WritableRecord[];
}

/**
 * What was wrong, as `error.data.reason`. "unfinished" comes with CANCELLED and TIMEOUT in an app: a write had begun, and
 * the tag may hold nothing now. The others come with NOT_FOUND.
 */
export type NfcReason = "off" | "notNdef" | "readOnly" | "tooSmall" | "unfinished";

export interface NfcApi {
  getState(): Promise<{ state: NfcState }>;
  readTag(options: { message?: string }): Promise<{ records: RawRecord[] }>;
  writeTag(options: { message?: string; records: RawRecord[] }): Promise<void>;
}

const plugin = definePlugin<NfcApi>("nfc", { methods: ["getState", "readTag", "writeTag"], web });

export interface Nfc extends Omit<Plugin<NfcApi>, "readTag" | "writeTag"> {
  /**
   * Waits for one tag and reads it. What it holds is a stranger's: check an address before you open it. An empty tag has
   * no records. Rejects CANCELLED when the person closes the sheet, TIMEOUT after 60 seconds, and NOT_FOUND with an
   * NfcReason in `error.data.reason`. Without a `message` Android shows nothing, and a browser never does: draw something
   * yourself there, and end the wait with a `signal`.
   */
  readTag(options?: ReadTagOptions, call?: CallOptions): Promise<{ records: NfcRecord[] }>;
  /** Waits for one tag and writes it. A tag that moves away too early is written when it is held to the phone again. */
  writeTag(options: WriteTagOptions, call?: CallOptions): Promise<void>;
}

/** NFC tags with NDEF data, on phones and in Chrome on Android. */
export const nfc: Nfc = {
  ...plugin,
  readTag: async ({ message } = {}, call = {}) => {
    const { records } = await plugin.readTag({ message }, call);
    return { records: fromRaw(records) };
  },
  writeTag: async ({ message, records }, call = {}) => {
    await plugin.writeTag({ message, records: toRaw(records) }, call);
  },
};
