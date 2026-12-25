// The rules of a transfer as the host receives it. ios/TransferPlan.swift and android/TransferPlan.kt hold the same.
import { checkObject, choice, invalidArgs, isOneOf } from "../../../packages/core/src/args.ts";
import { prepare } from "../../http/src/common.ts";
import type {
  TransferBase,
  TransferFile,
  TransferForm,
  TransferKind,
  TransferMethod,
  TransferNetwork,
  TransferParts,
} from "./index.ts";

const BASES: readonly TransferBase[] = ["data", "cache"];

/** How long a transfer waits for a network before it fails. iOS ends one of its own after the same seven days. */
export const PATIENCE = 7 * 24 * 3600_000;
export const MAX_ANSWER = 64 * 1024;
export const MAX_PARTS = 1000;

export interface TransferPlan {
  kind: TransferKind;
  url: string;
  method: "GET" | TransferMethod;
  headers: [string, string][];
  file: TransferFile;
  form: Required<TransferForm> | null;
  parts: TransferParts | null;
  forget: boolean;
  network: TransferNetwork;
  title: string | null;
}

const text = (value: unknown, key: string) => {
  if (typeof value !== "string" || !value.trim()) throw invalidArgs(`${key} must be a text`);
  return value;
};

function checkFile(value: unknown, key: string): TransferFile {
  const { base, path } = checkObject(value, key);
  if (!isOneOf(BASES, base)) throw invalidArgs(`${key}.base must be one of ${BASES.join(", ")}`);
  if (typeof path !== "string" || path.startsWith("/") || path.includes("\\") || path.includes("\0"))
    throw invalidArgs(`${key}.path must be a path inside its base, with "/" between the folders`);
  const segments = path.split("/").filter((segment) => segment !== "" && segment !== ".");
  if (!segments.length || segments.includes(".."))
    throw invalidArgs(`${key}.path must name a file inside its base (got ${path})`);
  return { base, path: segments.join("/") };
}

function checkForm(value: unknown, file: TransferFile): Required<TransferForm> | null {
  if (value === undefined || value === null) return null;
  const { field, fileName, type, fields } = checkObject(value, "form");
  const entries = Object.entries(fields ? checkObject(fields, "form.fields") : {});
  return {
    field: text(field, "form.field"),
    fileName: fileName ? text(fileName, "form.fileName") : file.path.slice(file.path.lastIndexOf("/") + 1),
    type: type ? text(type, "form.type") : "application/octet-stream",
    fields: Object.fromEntries(
      entries.map(([name, given]) => {
        if (typeof given !== "string") throw invalidArgs(`form.fields.${name} must be a string`);
        return [name, given];
      }),
    ),
  };
}

function checkParts(value: unknown, form: TransferForm | null): TransferParts | null {
  if (value === undefined || value === null) return null;
  const { size, field } = checkObject(value, "parts");
  if (!form) throw invalidArgs("parts need a form");
  if (!Number.isSafeInteger(size) || (size as number) < 1) throw invalidArgs("parts.size must be a number of bytes");
  return { size: size as number, field: text(field, "parts.field") };
}

export function checkPlan(kind: TransferKind, args: unknown): TransferPlan {
  const options = checkObject(args);
  const download = kind === "download";
  const file = checkFile(download ? options.to : options.from, download ? "to" : "from");
  const method = download ? "GET" : choice(options.method, ["POST", "PUT"] as const, "POST", "method");
  const { url, headers } = prepare({ url: options.url, method, headers: options.headers });
  if (headers.some(([name]) => name.toLowerCase() === "range"))
    throw invalidArgs("header Range is set by the transfer");
  const form = download ? null : checkForm(options.form, file);
  if (form && headers.some(([name]) => name.toLowerCase() === "content-type"))
    throw invalidArgs("header Content-Type is set by the form");
  return {
    kind,
    url,
    method,
    headers,
    file,
    form,
    parts: download ? null : checkParts(options.parts, form),
    forget: !download && options.forget === true,
    network: choice(options.network, ["any", "unmetered"] as const, "any", "network"),
    title: options.title === undefined || options.title === null ? null : text(options.title, "title"),
  };
}

/** What stands before and after the file in a form, as a browser writes it. */
export function formEnds(
  form: Required<TransferForm>,
  boundary: string,
  more: Record<string, string> = {},
): { head: string; tail: string } {
  const name = (value: string) => value.replace(/\n/g, "%0A").replace(/\r/g, "%0D").replace(/"/g, "%22");
  const fields = Object.entries({ ...form.fields, ...more }).map(
    ([key, value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${name(key)}"\r\n\r\n${value}\r\n`,
  );
  const type = form.type.replace(/[\r\n]/g, "");
  return {
    head: `${fields.join("")}--${boundary}\r\nContent-Disposition: form-data; name="${name(form.field)}"; filename="${name(form.fileName)}"\r\nContent-Type: ${type}\r\n\r\n`,
    tail: `\r\n--${boundary}--\r\n`,
  };
}
