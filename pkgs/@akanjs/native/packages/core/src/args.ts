import type { Platform } from "./boot.ts";
import { AkanNativeError } from "./errors.ts";

export const invalidArgs = (message: string) => new AkanNativeError("INVALID_ARGS", message);

export function checkObject(args: unknown, what = "options"): Record<string, unknown> {
  if (!args || typeof args !== "object" || Array.isArray(args)) throw invalidArgs(`${what} must be an object`);
  return args as Record<string, unknown>;
}

export function checkFlag(value: unknown, key: string): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value !== "boolean") throw invalidArgs(`${key} must be a boolean`);
  return value;
}

/** Whether `value` is one of `items`. `includes` alone takes nothing wider than an item, and narrows nothing. */
export const isOneOf = <T>(items: readonly T[], value: unknown): value is T => items.includes(value as T);

export function choice<T extends string>(value: unknown, allowed: readonly T[], fallback: T, name: string): T {
  if (value === undefined || value === null) return fallback;
  if (isOneOf(allowed, value)) return value;
  throw invalidArgs(`${name} must be one of ${allowed.join(", ")}`);
}

//? Checked before decoding: Bun's Buffer and android.util.Base64 skip bad characters, iOS Data(base64Encoded:) needs padding.
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

export const isBase64 = (data: string) =>
  BASE64.test(data) && data.length % 4 !== 1 && (!data.includes("=") || data.length % 4 === 0);

export function checkBase64(data: string): void {
  if (!isBase64(data)) throw invalidArgs("data is not valid base64");
}

export function base64ToBytes(data: string): Uint8Array {
  checkBase64(data);
  const binary = atob(data.padEnd(Math.ceil(data.length / 4) * 4, "="));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const native = (bytes as Uint8Array & { toBase64?: () => string }).toBase64;
  if (typeof native === "function") return native.call(bytes);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

//? iOS JSONSerialization drops a U+FEFF at the start of any string value, so such text crosses that bridge as base64.
export function protectLeadingBom<T extends { data?: unknown; encoding?: string }>(options: T, on: Platform): T {
  if (
    on !== "ios" ||
    typeof options.data !== "string" ||
    (options.encoding ?? "utf8") !== "utf8" ||
    !options.data.startsWith("\uFEFF")
  ) {
    return options;
  }
  return { ...options, data: bytesToBase64(new TextEncoder().encode(options.data)), encoding: "base64" };
}
