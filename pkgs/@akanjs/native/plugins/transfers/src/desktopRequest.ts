import { copyFile, mkdir, open, rename, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { errorMessage } from "../../../packages/core/src/errors.ts";
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import { checkScope, MAX_REDIRECTS, redirected, REDIRECTS, redirectTarget } from "../../http/src/common.ts";
import { formEnds, MAX_ANSWER } from "./common.ts";
import type { TransferRecord } from "./desktopRecords.ts";

export type Outcome = NonNullable<TransferRecord["end"]>;

/** What another try would not change: a full disk, a file that is gone, a certificate nobody vouches for. */
export class FinalFailure extends Error {}

const final = async <T>(work: Promise<T>): Promise<T> => {
  try {
    return await work;
  } catch (error) {
    throw new FinalFailure(errorMessage(error));
  }
};

const isFinal = (error: unknown) =>
  error instanceof FinalFailure ||
  error instanceof AkanNativeError ||
  /CERT|SIGNATURE|ERR_TLS/.test(String((error as { code?: unknown } | null)?.code ?? ""));

export interface RequestEnv {
  send: typeof fetch;
  signal: AbortSignal;
  /** The first bytes are here: from now on the record says how to go on after them. */
  began: () => void;
  /** Called when `record.bytes` or `record.total` moved. */
  moved: () => void;
}

/** One try of a transfer. Resolves with how it ended; rejects when it is worth another try. */
export async function attempt(record: TransferRecord, disk: { part: string; file: string }, env: RequestEnv) {
  try {
    return record.kind === "download"
      ? await download(record, disk.part, disk.file, env)
      : await upload(record, disk.part, disk.file, env);
  } catch (error) {
    if (!isFinal(error)) throw error;
    return { result: "failed", error: errorMessage(error) } satisfies Outcome;
  }
}

async function get(record: TransferRecord, extra: Record<string, string>, { send, signal }: RequestEnv) {
  let url = record.url;
  let hop: Parameters<typeof redirected>[1] = { method: "GET", headers: record.headers, body: null };
  for (let redirects = 0; ; redirects++) {
    const headers = { ...Object.fromEntries(hop.headers), ...extra, "Accept-Encoding": "identity" };
    const response = await send(url, { headers, redirect: "manual", signal });
    const location = REDIRECTS.has(response.status) ? response.headers.get("location") : null;
    if (location === null) return response;
    await response.body?.cancel();
    if (redirects === MAX_REDIRECTS)
      throw new FinalFailure(`${record.url} redirected more than ${MAX_REDIRECTS} times`);
    const next = redirectTarget(location, url);
    checkScope(record.scope, next, "redirect to");
    hop = redirected(response.status, hop, url, next);
    url = next;
  }
}

async function download(record: TransferRecord, part: string, file: string, env: RequestEnv): Promise<Outcome> {
  const had = record.validator
    ? await stat(part).then(
        ({ size }) => size,
        () => 0,
      )
    : 0;
  const range = had && record.validator ? { Range: `bytes=${had}-`, "If-Range": record.validator } : null;
  const response = await get(record, range ?? {}, env);
  if (response.status === 416 && range) {
    await response.body?.cancel();
    record.validator = null;
    return await download(record, part, file, env);
  }
  if (!response.ok) {
    await response.body?.cancel();
    return { result: "failed", status: response.status };
  }
  const goesOn = response.status === 206;
  const length = response.headers.get("content-length");
  const etag = response.headers.get("etag");
  record.validator = etag && !etag.startsWith("W/") ? etag : response.headers.get("last-modified");
  record.bytes = goesOn ? had : 0;
  record.total = length === null ? null : record.bytes + Number(length);
  env.began();
  env.moved();
  const out = await final(open(part, goesOn ? "a" : "w", 0o600));
  try {
    for await (const chunk of response.body ?? []) {
      await final(out.writeFile(chunk));
      record.bytes += chunk.length;
      env.moved();
    }
  } finally {
    await out.close();
  }
  if (record.total !== null && record.bytes !== record.total) throw new Error("the connection ended early");
  record.total = record.bytes;
  await final(put(part, file));
  return { result: "done", status: response.status };
}

async function put(part: string, file: string) {
  await mkdir(dirname(file), { recursive: true });
  try {
    await rename(part, file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    await copyFile(part, file);
    await rm(part, { force: true });
  }
}

const boundaryOf = ({ id }: TransferRecord) => `akan-${id}`;

/** A form's body, written before it is sent, so that every try sends a file whose length is known. */
export async function writeForm(record: TransferRecord, body: string, file: string, index?: number) {
  if (!record.form) return;
  const { size, field } = record.parts ?? {};
  const cut = size === undefined || index === undefined ? null : { from: index * size, to: (index + 1) * size };
  const { head, tail } = formEnds(record.form, boundaryOf(record), field ? { [field]: `${index}` } : {});
  const out = await open(body, "w", 0o600); // Bun's writer() leaves the end of a longer file that was there
  try {
    await out.writeFile(head);
    for await (const chunk of (cut ? Bun.file(file).slice(cut.from, cut.to) : Bun.file(file)).stream())
      await out.writeFile(chunk);
    await out.writeFile(tail);
  } finally {
    await out.close();
  }
}

async function upload(record: TransferRecord, part: string, file: string, env: RequestEnv): Promise<Outcome> {
  if (!record.parts) return await sendWhole(record, record.form ? part : file, env);
  const source = Bun.file(file);
  if (!(await source.exists())) throw new FinalFailure(`${record.file.path} is gone`);
  record.total = source.size;
  for (;;) {
    record.bytes = record.sent * record.parts.size;
    env.moved();
    await final(writeForm(record, part, file, record.sent));
    const end = await send(record, part, env);
    if (end.result !== "done" && (end.status === 408 || end.status === 429 || end.status >= 500))
      throw new Error(`the server answered ${end.status}`);
    if (end.result !== "done") return end;
    record.sent += 1;
    record.bytes = Math.min(record.sent * record.parts.size, record.total);
    env.began();
    env.moved();
    if (record.bytes === record.total) return end;
  }
}

async function sendWhole(record: TransferRecord, path: string, env: RequestEnv): Promise<Outcome> {
  if (!(await Bun.file(path).exists())) throw new FinalFailure(`${record.file.path} is gone`);
  record.bytes = 0;
  record.total = Bun.file(path).size;
  env.moved();
  const end = await send(record, path, env);
  record.bytes = record.total;
  env.moved();
  return end;
}

async function send(record: TransferRecord, path: string, env: RequestEnv) {
  const headers = new Headers(record.headers);
  if (record.form) headers.set("Content-Type", `multipart/form-data; boundary=${boundaryOf(record)}`);
  else if (!headers.has("content-type")) headers.set("Content-Type", "application/octet-stream");
  const response = await env.send(record.url, {
    method: record.method,
    headers,
    body: Bun.file(path),
    redirect: "manual",
    signal: env.signal,
  });
  const answer = { status: response.status, body: await start(response) };
  return { result: response.ok ? "done" : "failed", ...answer } satisfies Outcome;
}

async function start(response: Response) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    chunks.push(chunk);
    size += chunk.length;
    if (size >= MAX_ANSWER) break;
  }
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, MAX_ANSWER));
}
