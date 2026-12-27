import { invalidArgs } from "../../../packages/core/src/args.ts";

/** The Bluetooth base UUID: what a 16-bit or 32-bit number stands for. */
const BASE = "-0000-1000-8000-00805f9b34fb";
const SHORT = /^(?:[0-9a-f]{4}|[0-9a-f]{8})$/;
const LONG = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function fullUuid(uuid: unknown, what: string): string {
  const text = typeof uuid === "string" ? uuid.toLowerCase() : "";
  if (SHORT.test(text)) return `${text.padStart(8, "0")}${BASE}`;
  if (LONG.test(text)) return text;
  throw invalidArgs(`${what} must be a UUID such as "180d" or "6e400001-b5a3-f393-e0a9-e50e24dcca9e"`);
}

/** As the specifications write it: "180d" for a number the Bluetooth SIG gave out, else all of it, in lower case. */
export function shortUuid(uuid: string): string {
  const text = uuid.toLowerCase();
  if (!text.endsWith(BASE)) return text;
  const number = text.slice(0, -BASE.length);
  return number.startsWith("0000") ? number.slice(4) : number;
}

export const fullUuids = (uuids: readonly string[] = [], what = "services") =>
  uuids.map((uuid, index) => fullUuid(uuid, `${what}[${index}]`));
