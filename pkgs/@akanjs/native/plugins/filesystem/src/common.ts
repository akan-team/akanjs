// Argument checks and helpers shared by the web and desktop implementations. The Swift and Kotlin
// implementations mirror these rules (ios/FilesystemPlugin.swift, android/FilesystemPlugin.kt).
import { checkBase64, invalidArgs } from "../../../packages/core/src/args.ts";
import { AkanNativeError, type CallScope, scopePermits } from "../../../packages/core/src/index.ts";
import type { BaseDirectory, Encoding, EntryType } from "./index.ts";

export const BASES: readonly BaseDirectory[] = ["data", "cache", "documents", "temp"];

export function checkBase(base: unknown, key = "base"): BaseDirectory {
  if (typeof base !== "string" || !BASES.includes(base as BaseDirectory)) {
    throw invalidArgs(`${key} must be one of ${BASES.join(", ")}`);
  }
  return base as BaseDirectory;
}

/**
 * A path relative to a base directory, as segments. Only "/" separates segments; "" and "."
 * segments are dropped. Rejected: absolute paths, "..", backslashes and NUL, so a path can never
 * leave its base by its spelling (tauri/crates/tauri/src/path/mod.rs:47 SafePathBuf rejects any
 * ParentDir component the same way). Symbolic links are checked separately, after resolving.
 * `allowRoot`: whether "" (the base itself) is acceptable, e.g. for readDir.
 */
export function checkPath(path: unknown, allowRoot: boolean, key = "path"): string[] {
  if (typeof path !== "string") throw invalidArgs(`${key} must be a string`);
  if (path.startsWith("/"))
    throw invalidArgs(`${key} must be relative to its base directory, not absolute (got ${path})`);
  if (path.includes("\\")) throw invalidArgs(`${key} must use "/" as separator (got ${path})`);
  if (path.includes("\0")) throw invalidArgs(`${key} must not contain NUL`);
  const segments = path.split("/").filter((s) => s !== "" && s !== ".");
  if (segments.includes("..")) throw invalidArgs(`${key} must not contain ".." (got ${path})`);
  if (!allowRoot && segments.length === 0)
    throw invalidArgs(`${key} must name a file or folder inside the base directory`);
  return segments;
}

/**
 * PL-11: the app's capabilities may limit filesystem calls to scopes { base?, path? } (globs; the
 * path is relative to the base with "/" separators; an allowed wildcard never matches a dot file).
 * `fold`: the base is on a case-insensitive volume. Throws NOT_ALLOWED outside the call's scope.
 */
export function checkScope(scope: CallScope | undefined, base: BaseDirectory, segments: string[], fold = false): void {
  const path = segments.join("/");
  if (!scopePermits(scope, { base, path }, ["path"], [], fold)) {
    throw new AkanNativeError("NOT_ALLOWED", `${base}:${path || "."} is outside the app's capabilities`);
  }
}

export function checkEncoding(encoding: unknown, allowNone: boolean): Encoding | undefined {
  if (encoding === undefined || encoding === null) {
    if (allowNone) return undefined;
    return "utf8";
  }
  if (encoding !== "utf8" && encoding !== "base64") throw invalidArgs(`encoding must be "utf8" or "base64"`);
  return encoding;
}

/**
 * A FileRef served by the host: "/__akan_native/file/<id>", absolute on the app origin, or null. The origin
 * is the shell's (`__AKAN_NATIVE__.origin`); without one (the desktop plugin host, tests) either shell origin.
 */
export function fileRefId(
  url: string,
  origin = (globalThis as { __AKAN_NATIVE__?: { origin?: string } }).__AKAN_NATIVE__?.origin,
): string | null {
  let path = url;
  const at = url.indexOf("/__akan_native/file/");
  if (at > 0) {
    const prefix = url.slice(0, at);
    if (origin ? prefix !== origin : prefix !== "app://localhost" && prefix !== "https://app.localhost") return null;
    path = url.slice(at);
  }
  if (!path.startsWith("/__akan_native/file/")) return null;
  const id = path.slice("/__akan_native/file/".length);
  return /^[A-Za-z0-9_-]{1,128}(\.[A-Za-z0-9]{1,8})?$/.test(id) ? id : null;
}

// UTF-8 both ways. The byte order mark is kept (ignoreBOM), as Node, Swift and Kotlin keep it, so a
// read returns exactly what is on disk; invalid bytes decode to U+FFFD on every platform.
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const encoder = new TextEncoder();
export const decodeUtf8 = (bytes: Uint8Array) => decoder.decode(bytes);
export const encodeUtf8 = (text: string) => encoder.encode(text);

/** Content to write: text or base64 `data`, or a `url` to copy from. Exactly one. */
export type WriteSource = { kind: "data"; data: string; encoding: Encoding } | { kind: "url"; url: string };

export function checkWriteSource(args: Record<string, unknown>): WriteSource {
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
  const encoding = checkEncoding(args.encoding, false)!;
  if (encoding === "base64") checkBase64(args.data);
  return { kind: "data", data: args.data, encoding };
}

export { mimeFor } from "../../../packages/core/src/index.ts";

export function sortEntries<T extends { name: string }>(entries: T[]): T[] {
  return entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** Runs tasks one after another in call order, so un-awaited calls (e.g. append chunks) land in order. */
export function serialQueue() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T> | T): Promise<T> => {
    const run = tail.then(task);
    tail = run.catch(() => {});
    return run;
  };
}

export type { EntryType };
