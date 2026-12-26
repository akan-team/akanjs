import { base64ToBytes, bytesToBase64 } from "../../../packages/core/src/args.ts";
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import type { NfcRecord, RawRecord, WritableRecord } from "./index.ts";

/** NDEF's type name formats, as in Android's NdefRecord and Apple's NFCTypeNameFormat. */
export const FORMAT = { empty: 0, wellKnown: 1, mime: 2, absoluteUrl: 3, external: 4, unknown: 5 } as const;

/** NFC Forum, URI Record Type Definition 1.0, table 3: the first byte of the payload stands for the start of the address. */
const URL_STARTS = [
  "",
  "http://www.",
  "https://www.",
  "http://",
  "https://",
  "tel:",
  "mailto:",
  "ftp://anonymous:anonymous@",
  "ftp://ftp.",
  "ftps://",
  "sftp://",
  "smb://",
  "nfs://",
  "ftp://",
  "dav://",
  "news:",
  "telnet://",
  "imap:",
  "rtsp://",
  "urn:",
  "pop:",
  "sip:",
  "sips:",
  "tftp:",
  "btspp://",
  "btl2cap://",
  "btgoep://",
  "tcpobex://",
  "irdaobex://",
  "file://",
  "urn:epc:id:",
  "urn:epc:tag:",
  "urn:epc:pat:",
  "urn:epc:raw:",
  "urn:epc:",
  "urn:nfc:",
];
const UTF16 = 0x80;
const LANGUAGE_LENGTH = 0x3f;
const MIME = /^[\w!#$&^.+-]+\/[\w!#$&^.+-]+(?:\s*;.*)?$/;

const utf8 = (text: string) => new TextEncoder().encode(text);
const textOf = (bytes: Uint8Array, encoding = "utf-8") => new TextDecoder(encoding).decode(bytes);
const raw = (format: number, type: string, payload: Uint8Array): RawRecord => ({
  format,
  type: bytesToBase64(utf8(type)),
  payload: bytesToBase64(payload),
});
const withFirst = (first: number, ...rest: Uint8Array[]) => {
  const bytes = new Uint8Array(rest.reduce((length, part) => length + part.length, 1));
  bytes[0] = first;
  let at = 1;
  for (const part of rest) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
};

const pageLanguage = () => (typeof document === "undefined" ? "" : document.documentElement.lang) || "en";

const encodeUrl = (url: string): RawRecord => {
  if (!URL.canParse(url)) throw new AkanNativeError("INVALID_ARGS", `"${url}" is not a whole address`);
  const start = URL_STARTS.reduce(
    (best, each, at) => (url.startsWith(each) && each.length > (URL_STARTS[best] ?? "").length ? at : best),
    0,
  );
  return raw(FORMAT.wellKnown, "U", withFirst(start, utf8(url.slice((URL_STARTS[start] ?? "").length))));
};

const encodeText = (text: string, language = pageLanguage()): RawRecord => {
  const tag = utf8(language);
  if (tag.length === 0 || tag.length > LANGUAGE_LENGTH)
    throw new AkanNativeError("INVALID_ARGS", "language must be a tag of 1 to 63 characters");
  return raw(FORMAT.wellKnown, "T", withFirst(tag.length, tag, utf8(text)));
};

const encode = (record: WritableRecord): RawRecord => {
  if (record.type === "url") return encodeUrl(record.url);
  if (record.type === "text") return encodeText(record.text, record.language);
  if (record.type !== "mime")
    throw new AkanNativeError("INVALID_ARGS", "a tag takes records of the type url, text or mime");
  if (!MIME.test(record.mime) || record.mime.length > 255)
    throw new AkanNativeError("INVALID_ARGS", `"${record.mime}" is not a mime type`);
  return raw(FORMAT.mime, record.mime, record.data);
};

export const toRaw = (records: WritableRecord[]): RawRecord[] => {
  if (records.length === 0) throw new AkanNativeError("INVALID_ARGS", "records must hold at least one record");
  return records.map(encode);
};

const decodeText = (payload: Uint8Array): NfcRecord | null => {
  const status = payload[0] ?? 0;
  const start = 1 + (status & LANGUAGE_LENGTH);
  if (payload.length < start) return null;
  const rest = payload.subarray(start);
  const isLittle = rest[0] === 0xff && rest[1] === 0xfe;
  const encoding = status & UTF16 ? (isLittle ? "utf-16le" : "utf-16be") : "utf-8";
  return { type: "text", text: textOf(rest, encoding), language: textOf(payload.subarray(1, start)) };
};

const decode = ({ format, type, payload }: RawRecord): NfcRecord | null => {
  const name = textOf(base64ToBytes(type));
  const data = base64ToBytes(payload);
  const start = data[0] === undefined ? undefined : URL_STARTS[data[0]];
  if (format === FORMAT.empty) return null;
  if (format === FORMAT.absoluteUrl) return { type: "url", url: name };
  if (format === FORMAT.mime) return { type: "mime", mime: name, data };
  if (format === FORMAT.wellKnown && name === "U" && start !== undefined)
    return { type: "url", url: start + textOf(data.subarray(1)) };
  const text = format === FORMAT.wellKnown && name === "T" ? decodeText(data) : null;
  return text ?? { type: "other", name, data };
};

export const fromRaw = (records: RawRecord[]): NfcRecord[] => records.map(decode).filter((record) => record !== null);
