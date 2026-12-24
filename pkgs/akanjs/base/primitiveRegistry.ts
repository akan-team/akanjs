//? Registered here, beside the instance the client import map serves: a locale imported from a route chunk lands on
//? that chunk's own dayjs copy.
import "dayjs/locale/ko";
import dayjsLib, { type Dayjs } from "dayjs";
import { ScalarError } from "./scalarError";
import { BYTE_STREAM, CLIENT_VALUE, DEFAULT_VALUE, EXAMPLE_VALUE, PURIFIED_VALUE, SERVER_VALUE } from "./symbols";
import type { Cls } from "./types";

export type { Dayjs };

export const dayjs = dayjsLib;

export class PrimitiveRegistry {
  static readonly #namePrimitiveMap = new Map<string, typeof PrimitiveScalar>();
  static readonly #primitiveNameMap = new Map<typeof PrimitiveScalar, string>();
  //? A second registration of a refName replaces the first rather than throwing: HMR re-evaluates the module that
  //? declared the scalar, and the registry cannot tell that apart from a clash. The old class keeps its name.
  static register(scalar: typeof PrimitiveScalar) {
    PrimitiveRegistry.#namePrimitiveMap.set(scalar.refName, scalar);
    PrimitiveRegistry.#primitiveNameMap.set(scalar, scalar.refName);
  }
  static get(name: string): typeof PrimitiveScalar {
    const scalar = PrimitiveRegistry.#namePrimitiveMap.get(name);
    if (!scalar) throw new ScalarError("scalarNotFound", `Scalar ${name} not found`);
    return scalar;
  }
  static getName(scalar: typeof PrimitiveScalar): string {
    const name = PrimitiveRegistry.#primitiveNameMap.get(scalar);
    if (!name) throw new ScalarError("scalarNotFound", `Scalar ${scalar} not found`);
    return name;
  }
  static has(modelRef: Cls): boolean {
    return PrimitiveRegistry.#primitiveNameMap.has(modelRef as typeof PrimitiveScalar);
  }
  static hasName(name: string): boolean {
    return PrimitiveRegistry.#namePrimitiveMap.has(name);
  }
  static getNames(): string[] {
    return [...PrimitiveRegistry.#namePrimitiveMap.keys()];
  }
  static getAll(): (typeof PrimitiveScalar)[] {
    return [...PrimitiveRegistry.#namePrimitiveMap.values()];
  }
  /** The agent face `modelRef` declares, or null for anything that is not a registered primitive declaring one. */
  static agentOf(modelRef: unknown): PrimitiveAgentFace | null {
    if (!PrimitiveRegistry.#primitiveNameMap.has(modelRef as typeof PrimitiveScalar)) return null;
    return (modelRef as typeof PrimitiveScalar).agent ?? null;
  }
}

export interface PrimitiveJsonSchema {
  [key: string]: unknown;
}

/**
 * How an agent sees a primitive whose stored shape is not the one a model should read: `schema` is its published shape
 * and `read` maps a stored or wire value into it. No `write`: every input already runs through `parseValue`.
 */
export interface PrimitiveAgentFace<Value = unknown> {
  schema: PrimitiveJsonSchema;
  read(value: Value): unknown;
}

export type PrimitiveValue = string | number | boolean | Dayjs | Date | Uint8Array | object | null | undefined;
export class PrimitiveScalar {
  static refName: string;
  static [SERVER_VALUE]: unknown;
  static [CLIENT_VALUE]: unknown;
  static [DEFAULT_VALUE]: unknown = null;
  static [PURIFIED_VALUE]: unknown = null;
  static [EXAMPLE_VALUE]: unknown = null;
  /** The wire shape, for a primitive the built-in schema table cannot know. Absent, it is published as a string. */
  static jsonSchema?: PrimitiveJsonSchema;
  static isWireValue?: (value: unknown) => boolean;
  /** Absent, an agent sees the wire shape. */
  static agent?: PrimitiveAgentFace;

  static validate(value: PrimitiveValue): boolean {
    return true;
  }
  static parseValue(value: PrimitiveValue): PrimitiveValue {
    return value;
  }
  static serializeValue(value: PrimitiveValue): PrimitiveValue {
    return value;
  }
  static _parse(
    this: typeof PrimitiveScalar,
    input: PrimitiveValue,
    { optional = false }: { optional?: boolean } = {},
  ): PrimitiveValue {
    if (optional && (input === null || input === undefined)) return undefined;
    const value = this.parseValue(input);
    this._checkValue(value, { optional });
    return value;
  }
  static _serialize(
    this: typeof PrimitiveScalar,
    value: PrimitiveValue,
    { optional = false }: { optional?: boolean } = {},
  ): PrimitiveValue {
    this._checkValue(value, { optional });
    if (value === null || value === undefined) return undefined;
    return this.serializeValue(value);
  }
  static _checkValue(
    this: typeof PrimitiveScalar,
    value: PrimitiveValue,
    { optional = false }: { optional?: boolean } = {},
  ): void {
    if (value === null || value === undefined) {
      if (optional) return;
      else throw new ScalarError("missingValue", `Required ${this.refName} value: ${value}`);
    }
    if (!this.validate(value)) throw new ScalarError("invalidValue", `Invalid ${this.refName} value: ${value}`);
  }
}

/** Safe integers only. */
export class Int extends PrimitiveScalar {
  static override refName: "Int" = "Int";
  static override [SERVER_VALUE]: number;
  static override [CLIENT_VALUE]: number;
  static override [DEFAULT_VALUE]: number = 0;
  static override [PURIFIED_VALUE]: number = 0;
  static override [EXAMPLE_VALUE]: number = 0;
  static override jsonSchema: PrimitiveJsonSchema = { type: "integer" };
  static override isWireValue = (value: unknown) => typeof value === "number";

  static override validate(value: string | number): boolean {
    return typeof value === "number" && Number.isSafeInteger(value);
  }
  static override parseValue(input: string | number): number {
    return Number(input);
  }
  static override serializeValue(value: number): number {
    return value;
  }
}
PrimitiveRegistry.register(Int);

/** Finite numbers only. */
export class Float extends PrimitiveScalar {
  static override refName: "Float" = "Float";
  static override [SERVER_VALUE]: number;
  static override [CLIENT_VALUE]: number;
  static override [DEFAULT_VALUE]: number = 0;
  static override [PURIFIED_VALUE]: number = 0;
  static override [EXAMPLE_VALUE]: number = 0;
  static override jsonSchema: PrimitiveJsonSchema = { type: "number" };
  static override isWireValue = (value: unknown) => typeof value === "number";

  static override validate(value: string | number): boolean {
    return typeof value === "number" && Number.isFinite(value);
  }
  static override parseValue(input: string | number): number {
    return Number(input);
  }
  static override serializeValue(value: number): number {
    return value;
  }
}
PrimitiveRegistry.register(Float);

/** 24 hexadecimal characters. */
export class ID extends PrimitiveScalar {
  static override refName: "ID" = "ID";
  static override [SERVER_VALUE]: string;
  static override [CLIENT_VALUE]: string;
  static override [DEFAULT_VALUE]: string = "";
  static override [PURIFIED_VALUE]: string = "";
  static override [EXAMPLE_VALUE]: string = "1234567890abcdef12345678";
  static readonly pattern = "^[0-9a-fA-F]{24}$";
  static readonly #shape = new RegExp(ID.pattern);
  static override jsonSchema: PrimitiveJsonSchema = { type: "string" };
  static override isWireValue = (value: unknown) => typeof value === "string";

  static override validate(value: string): boolean {
    if (typeof value !== "string") return false;
    return ID.#shape.test(value);
  }
  static override parseValue(input: string): string {
    return String(input);
  }
  static override serializeValue(value: string): string {
    return String(value);
  }
  static override _checkValue(value: PrimitiveValue, options: { optional?: boolean } = {}): void {
    if (value === ID[DEFAULT_VALUE]) return;
    super._checkValue(value, options);
  }
}
PrimitiveRegistry.register(ID);

/** An intentionally open payload. */
export class Any extends PrimitiveScalar {
  static override refName: "Any" = "Any";
  static override [DEFAULT_VALUE]: object | null = null;
  static override [EXAMPLE_VALUE]: object = {};
  static override jsonSchema: PrimitiveJsonSchema = {};
}
PrimitiveRegistry.register(Any);

type NodeBuffer = Uint8Array<ArrayBuffer> & { toString(encoding: string): string };
interface BufferCtor {
  from(buffer: ArrayBufferLike, byteOffset: number, length: number): NodeBuffer;
  from(text: string, encoding: string): NodeBuffer;
}

export class Binary extends PrimitiveScalar {
  static override refName: "Binary" = "Binary";
  static override [SERVER_VALUE]: Uint8Array;
  static override [CLIENT_VALUE]: Uint8Array;
  static override [DEFAULT_VALUE]: Uint8Array | null = null;
  static override [PURIFIED_VALUE]: Uint8Array | null = null;
  static override [EXAMPLE_VALUE]: string = "AAEC";
  static override jsonSchema: PrimitiveJsonSchema = { type: "string", contentEncoding: "base64" };

  static override validate(value: Uint8Array | string): boolean {
    return value instanceof Uint8Array || typeof value === "string";
  }
  static override parseValue(input: Uint8Array | string): Uint8Array {
    if (typeof input !== "string") return input;
    const text = input.replace(/[\r\n]+/g, "");
    if (!Binary.#isBase64(text)) throw new ScalarError("invalidValue", "Invalid Binary value: the text is not base64");
    return Binary.fromBase64(text);
  }
  //? `Buffer` reads the URL-safe alphabet and a text without padding right, and skips over anything else it does not know.
  static #isBase64(text: string): boolean {
    if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(text)) return false;
    return text.endsWith("=") ? text.length % 4 === 0 : text.length % 4 !== 1;
  }
  static override serializeValue(value: Uint8Array | string): string {
    return typeof value === "string" ? value : Binary.toBase64(value);
  }

  static toBase64(bytes: Uint8Array): string {
    const buffer = (globalThis as { Buffer?: BufferCtor }).Buffer;
    if (buffer) return buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
    let binary = "";
    for (let idx = 0; idx < bytes.length; idx += 0x8000)
      binary += String.fromCharCode(...bytes.subarray(idx, idx + 0x8000));
    return btoa(binary);
  }
  static fromBase64(text: string): Uint8Array<ArrayBuffer> {
    const buffer = (globalThis as { Buffer?: BufferCtor }).Buffer;
    if (buffer) return buffer.from(text, "base64");
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let idx = 0; idx < binary.length; idx += 1) bytes[idx] = binary.charCodeAt(idx);
    return bytes;
  }
}
PrimitiveRegistry.register(Binary);

export class Upload extends PrimitiveScalar {
  static override refName: "Upload" = "Upload";
  static override [SERVER_VALUE]: File;
  static override [CLIENT_VALUE]: File;
  static override [DEFAULT_VALUE]: File | null = null;
  static override [PURIFIED_VALUE]: File;
  static override [EXAMPLE_VALUE] = "FileUpload";
  static override jsonSchema: PrimitiveJsonSchema = { type: "string", format: "binary" };
  __TEMP_TYPE__: "Upload" = "Upload";
}
PrimitiveRegistry.register(Upload);

export interface ByteStreamOption {
  /** Unset, a `Blob`'s own type, else `application/octet-stream`. */
  contentType?: string;
  /** What the caller saves it as. Any text is safe here, a name a user typed included. */
  fileName?: string;
  /** Bytes in all, for a stream that knows; a `Blob` tells its own. The caller shows progress from it. */
  size?: number;
  /** Lets a browser that opens the URL show it in place. Only for content you made: an uploaded HTML file would run. */
  inline?: boolean;
}
export interface ByteStreamDownload {
  readonly [BYTE_STREAM]: true;
  readonly source: ReadableStream<Uint8Array> | Blob;
  readonly option: ByteStreamOption;
}
export type ByteStreamSource = ReadableStream<Uint8Array> | Blob | Response | ByteStreamDownload;
export interface ByteStreamInfo {
  contentType: string;
  fileName: string | null;
  /** `null` when the server did not know it. */
  size: number | null;
}

/** An HTTP answer sent as it is read: a handler returns the bytes' source, and the caller gets a `Response`. */
export class ByteStream extends PrimitiveScalar {
  static override refName: "ByteStream" = "ByteStream";
  static override [SERVER_VALUE]: ByteStreamSource;
  static override [CLIENT_VALUE]: Response;
  static override [EXAMPLE_VALUE]: string = "ByteStream";
  static override jsonSchema: PrimitiveJsonSchema = { type: "string", format: "binary" };
  //? Content-Length names the compressed size, and Bun drops it from a stream; this one is always the source's.
  static readonly sizeHeader = "x-akan-stream-size";

  /** Names what a handler sends: `ByteStream.of(Bun.file(path), { fileName: "backup.zip" })`. */
  static of(source: ReadableStream<Uint8Array> | Blob, option: ByteStreamOption = {}): ByteStreamDownload {
    return { [BYTE_STREAM]: true, source, option };
  }
  static isDownload(value: unknown): value is ByteStreamDownload {
    return typeof value === "object" && value !== null && BYTE_STREAM in value;
  }
  static infoOf({ headers }: Pick<Response, "headers">): ByteStreamInfo {
    const size = headers.get(ByteStream.sizeHeader);
    return {
      contentType: headers.get("content-type") ?? "application/octet-stream",
      fileName: ByteStream.#fileNameOf(headers.get("content-disposition") ?? ""),
      size: size === null ? null : Number(size),
    };
  }
  static #fileNameOf(disposition: string): string | null {
    const encoded = /;\s*filename\*\s*=\s*UTF-8'[^']*'([^;\s]+)/i.exec(disposition)?.[1];
    const quoted = /;\s*filename\s*=\s*"((?:[^"\\]|\\.)*)"/i.exec(disposition)?.[1]?.replace(/\\(.)/g, "$1");
    const plain = /;\s*filename\s*=\s*([^\s";]+)/i.exec(disposition)?.[1];
    try {
      if (encoded) return decodeURIComponent(encoded);
    } catch {
      // A malformed escape: the plain name beside it still stands.
    }
    return quoted ?? plain ?? null;
  }
}
PrimitiveRegistry.register(ByteStream);

export type ImageResultMimeType = (typeof ImageResult.mimeTypes)[number];
export interface ImageResultValue {
  /** Standard padded base64, without a `data:` prefix. */
  data: string;
  mimeType: ImageResultMimeType;
  caption?: string | null;
}

/** A picture an endpoint returns: JSON over HTTP, an image content block over MCP. Not storable. */
export class ImageResult extends PrimitiveScalar {
  static override refName: "ImageResult" = "ImageResult";
  static override [SERVER_VALUE]: ImageResultValue;
  static override [CLIENT_VALUE]: ImageResultValue;
  static override [DEFAULT_VALUE]: ImageResultValue | null = null;
  static override [PURIFIED_VALUE]: ImageResultValue | null = null;
  static override [EXAMPLE_VALUE]: ImageResultValue = {
    data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
    mimeType: "image/png",
    caption: "A 1x1 pixel.",
  };
  //? The image types MCP clients forward to Anthropic and OpenAI models; an SVG or a BMP is refused by both.
  static readonly mimeTypes = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
  static override jsonSchema: PrimitiveJsonSchema = {
    type: "object",
    properties: {
      data: { type: "string", contentEncoding: "base64" },
      mimeType: { type: "string", enum: [...ImageResult.mimeTypes] },
      caption: { type: ["string", "null"] },
    },
    required: ["data", "mimeType"],
    additionalProperties: false,
  };
  //? Only the MCP tool path can show a model the picture; every other agent read gets the caption, not the base64.
  static override agent: PrimitiveAgentFace<ImageResultValue> = {
    schema: {
      type: "object",
      properties: { mimeType: { type: "string" }, caption: { type: "string" } },
      required: ["mimeType"],
    },
    read: ({ mimeType, caption }) => (caption ? { mimeType, caption } : { mimeType }),
  };

  static override validate(value: ImageResultValue): boolean {
    if (!value || typeof value !== "object") return false;
    const { data, mimeType, caption } = value;
    return (
      typeof data === "string" &&
      ImageResult.#isBase64(data) &&
      (ImageResult.mimeTypes as readonly string[]).includes(mimeType) &&
      (caption === undefined || caption === null || typeof caption === "string")
    );
  }

  static #isBase64(data: string) {
    return data.length > 0 && data.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(data);
  }
}
PrimitiveRegistry.register(ImageResult);

declare global {
  interface StringConstructor {
    refName: "String";
    [SERVER_VALUE]: string;
    [CLIENT_VALUE]: string;
    [DEFAULT_VALUE]: string;
    [PURIFIED_VALUE]: string;
    [EXAMPLE_VALUE]: string;
    jsonSchema: PrimitiveJsonSchema;
    isWireValue(value: unknown): boolean;
    validate(value: string): boolean;
    parseValue(input: string): string;
    serializeValue(value: string): string;
    _parse(input: string): string;
    _serialize(value: string): string;
    _checkValue(value: string): void;
  }
  interface BooleanConstructor {
    refName: "Boolean";
    [SERVER_VALUE]: boolean;
    [CLIENT_VALUE]: boolean;
    [DEFAULT_VALUE]: boolean;
    [PURIFIED_VALUE]: boolean;
    [EXAMPLE_VALUE]: boolean;
    jsonSchema: PrimitiveJsonSchema;
    isWireValue(value: unknown): boolean;
    validate(value: boolean | number | string): boolean;
    parseValue(input: boolean | number | string): boolean | number | string;
    serializeValue(value: boolean | number | string): boolean | number | string;
    _parse(input: boolean | number | string): boolean;
    _serialize(value: boolean | number | string): boolean;
    _checkValue(value: boolean | number | string): void;
  }
  interface DateConstructor {
    refName: "Date";
    [SERVER_VALUE]: Dayjs;
    [CLIENT_VALUE]: Dayjs;
    [DEFAULT_VALUE]: Dayjs;
    [PURIFIED_VALUE]: Dayjs;
    [EXAMPLE_VALUE]: Dayjs;
    jsonSchema: PrimitiveJsonSchema;
    isWireValue(value: unknown): boolean;
    validate(value: Date): boolean;
    parseValue(input: Date): Dayjs;
    serializeValue(value: Dayjs | Date): Date;
    _parse(input: Date): Dayjs;
    _serialize(value: Dayjs | Date): Date;
    _checkValue(value: Date): void;
  }
}

const isBlankOrInvalid = (refName: string, value: PrimitiveValue) =>
  value === "" ||
  (refName === "Date" && typeof value === "string" && Number.isNaN(new Date(value).getTime())) ||
  (refName === "Date" && value instanceof Date && Number.isNaN(value.getTime())) ||
  (!!value && typeof value === "object" && "isValid" in value && !(value as { isValid: () => boolean }).isValid());

const scalarPrimitiveStatics = {
  _parse: PrimitiveScalar._parse,
  _serialize(
    this: typeof PrimitiveScalar,
    value: PrimitiveValue,
    { optional = false }: { optional?: boolean } = {},
  ): PrimitiveValue {
    if (optional && isBlankOrInvalid(this.refName, value)) return undefined;
    this._checkValue(value, { optional });
    if (value === null || value === undefined) return undefined;
    return this.serializeValue(value);
  },
  _checkValue(
    this: typeof PrimitiveScalar,
    value: PrimitiveValue,
    { optional = false }: { optional?: boolean } = {},
  ): void {
    if (value === null || value === undefined) {
      if (optional) return;
      else throw new ScalarError("missingValue", `Required ${this.refName} value: ${value}`);
    }
    if (optional && isBlankOrInvalid(this.refName, value)) return;
    if (!this.validate(value)) throw new ScalarError("invalidValue", `Invalid ${this.refName} value: ${value}`);
  },
};

Object.assign(String, scalarPrimitiveStatics, {
  refName: "String",
  [DEFAULT_VALUE]: "",
  [EXAMPLE_VALUE]: "String",
  jsonSchema: { type: "string" },
  isWireValue: (value: unknown) => typeof value === "string",
  validate(value: string) {
    return typeof value === "string";
  },
  parseValue(input: string) {
    return String(input);
  },
  serializeValue(value: string) {
    return String(value);
  },
});
PrimitiveRegistry.register(String);

// Query strings, path params, and FormData fields arrive as text, so the wire spellings normalize here.
const normalizeBooleanPrimitiveValue = (value: boolean | number | string): boolean | null => {
  if (typeof value === "boolean") return value;
  if (value === 1) return true;
  if (value === 0) return false;
  if (typeof value !== "string") return null;
  const text = value.trim().toLowerCase();
  if (text === "true" || text === "1") return true;
  if (text === "false" || text === "0") return false;
  return null;
};

Object.assign(Boolean, {
  ...scalarPrimitiveStatics,
  refName: "Boolean",
  [DEFAULT_VALUE]: false,
  [EXAMPLE_VALUE]: true,
  jsonSchema: { type: "boolean" },
  isWireValue: (value: unknown) => typeof value === "boolean",
  validate(value: boolean | number | string) {
    return normalizeBooleanPrimitiveValue(value) !== null;
  },
  parseValue(input: boolean | number | string) {
    return normalizeBooleanPrimitiveValue(input) ?? input;
  },
  serializeValue(value: boolean | number | string) {
    return normalizeBooleanPrimitiveValue(value) ?? value;
  },
});
PrimitiveRegistry.register(Boolean);

Object.assign(Date, {
  ...scalarPrimitiveStatics,
  refName: "Date",
  [DEFAULT_VALUE]: dayjs(new Date(-1)),
  [EXAMPLE_VALUE]: dayjs("2026-01-01T00:00:00.000Z"),
  jsonSchema: { type: "string", format: "date-time" },
  isWireValue: (value: unknown) =>
    typeof value === "string" || typeof value === "number" || value instanceof Date || dayjs.isDayjs(value),
  validate(value: Date | string | number) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return false;
    return true;
  },
  parseValue(input: Date | string | number | Dayjs) {
    return dayjs(input);
  },
  serializeValue(value: Dayjs | Date | string | number) {
    if (value instanceof Date) return value;
    if (typeof value === "string" || typeof value === "number") return dayjs(value).toDate();
    return value.toDate();
  },
});
PrimitiveRegistry.register(Date);

export type DefaultPrimitiveName =
  | "String"
  | "Boolean"
  | "Date"
  | "Int"
  | "Float"
  | "ID"
  | "Any"
  | "Binary"
  | "ByteStream"
  | "Upload"
  | "ImageResult";
