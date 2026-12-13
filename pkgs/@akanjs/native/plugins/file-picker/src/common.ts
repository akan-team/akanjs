// Argument checks shared by the web and desktop implementations; ios/FilePickerPlugin.swift and
// android/FilePickerPlugin.kt apply the same rules.
import { checkBase64, invalidArgs } from "../../../packages/core/src/args.ts";

const MIME = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/([a-z0-9][a-z0-9!#$&^_.+-]*|\*)$/;
const EXTENSION = /^[a-z0-9][a-z0-9_+-]*(\.[a-z0-9_+-]+)*$/;

/**
 * File types as given to pickFiles: MIME types ("image/png", "image/*") or file name extensions
 * ("pdf" or ".pdf"). Normalized to lower case, extensions without the dot. "*\/*" or no types
 * means any file.
 */
export function checkTypes(types: unknown): string[] {
  if (types === undefined || types === null) return [];
  if (!Array.isArray(types)) throw invalidArgs("types must be an array of MIME types or extensions");
  const out: string[] = [];
  for (const type of types) {
    if (typeof type !== "string") throw invalidArgs("types must be an array of MIME types or extensions");
    const t = type.trim().toLowerCase().replace(/^\./, "");
    if (t === "*/*") return [];
    if (t.includes("/") ? !MIME.test(t) : !EXTENSION.test(t) || t.length > 32)
      throw invalidArgs(`not a MIME type or file extension: ${type}`);
    if (!out.includes(t)) out.push(t);
  }
  return out;
}

/** A file name for saveFile: one path segment, no control characters. */
export function checkName(name: unknown): string {
  if (typeof name !== "string" || name.trim().length === 0) throw invalidArgs("name must be a non-empty file name");
  if (name.length > 255) throw invalidArgs("name is longer than 255 characters");
  if (
    /[/\\]/.test(name) ||
    [...name].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f) ||
    name === "." ||
    name === ".."
  )
    throw invalidArgs(`name must be a file name, not a path (got ${name})`);
  return name;
}

export const DEFAULT_LIMIT = 1000;
export const MAX_LIMIT = 10000;

export function checkLimit(value: unknown): number {
  if (value === undefined || value === null) return DEFAULT_LIMIT;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_LIMIT) {
    throw invalidArgs(`limit must be an integer from 1 to ${MAX_LIMIT}`);
  }
  return value;
}

export function checkMime(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string" || !MIME.test(value.toLowerCase()) || value.endsWith("/*"))
    throw invalidArgs("mime must be a MIME type such as text/csv");
  return value.toLowerCase();
}

export type SaveSource = { kind: "data"; data: string; encoding: "utf8" | "base64" } | { kind: "url"; url: string };

/** Content for saveFile: `data` (text, or base64 with encoding) or `url`. Exactly one. */
export function checkSaveSource(args: Record<string, unknown>): SaveSource {
  const hasData = args.data !== undefined && args.data !== null;
  const hasUrl = args.url !== undefined && args.url !== null;
  if (hasData === hasUrl) throw invalidArgs("pass either data or url");
  if (hasUrl) {
    if (typeof args.url !== "string" || args.url.length === 0) throw invalidArgs("url must be a non-empty string");
    if (args.encoding !== undefined && args.encoding !== null) throw invalidArgs("encoding applies to data, not url");
    return { kind: "url", url: args.url };
  }
  if (typeof args.data !== "string")
    throw invalidArgs('data must be a string (text, or base64 with encoding: "base64")');
  const encoding = args.encoding ?? "utf8";
  if (encoding !== "utf8" && encoding !== "base64") throw invalidArgs('encoding must be "utf8" or "base64"');
  if (encoding === "base64") checkBase64(args.data);
  return { kind: "data", data: args.data, encoding };
}

/** A FileRef served by the host: "/__akan_native/file/<id>", optionally on the app origin. */
export function isFileRef(url: string): boolean {
  const m =
    /^(?:app:\/\/localhost|https:\/\/app\.localhost)?\/__akan_native\/file\/([A-Za-z0-9_-]{1,128}(\.[A-Za-z0-9]{1,8})?)$/.exec(
      url,
    );
  return m !== null;
}

/** Hidden entries (".DS_Store", ".git/…") are left out of pickDirectory everywhere. */
export const isHidden = (relativePath: string) => relativePath.split("/").some((s) => s.startsWith("."));
