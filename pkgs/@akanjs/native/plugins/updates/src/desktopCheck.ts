import { createPublicKey, verify } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import {
  appManifestUrl,
  checkUpdateEnvelope,
  isBundleId,
  isUpdateKeyId,
  isUpdatePublicKey,
  manifestExpiry,
  MAX_REVOKE_KEYS,
  updateDecision,
} from "../../../packages/core/src/kernel.ts";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import {
  ifRunning,
  type Manifest,
  need,
  readState,
  refused,
  type Release,
  ring,
  runningSequence,
  serverRefusal,
  signerOf,
  type State,
  systemRefusal,
  type Updater,
  type UpdatesConfig,
  writeState,
} from "./desktopState.ts";
import type { UpdateCheck } from "./index.ts";
import { claimedRelease } from "./reports.ts";

const MAX_MANIFEST = 1 << 20;
const MAX_SIGNATURE = 1024;
// A 1 MiB manifest is 1.4 MiB in base64.
const MAX_ENVELOPE = 3 << 19;
const verifies = (bytes: Uint8Array, signature: Uint8Array, publicKey: string) => {
  const spki = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(publicKey, "base64")]);
  return verify(null, bytes, createPublicKey({ key: spki, format: "der", type: "spki" }), signature);
};

/**
 * At most `limit` bytes (the manifest and its signature are read before they are verified, so a
 * bad server or a changed response could otherwise send anything; a file has its signed size).
 */
export const fetchBytes = async (url: string, limit: number, ctx?: DesktopContext): Promise<Uint8Array> => {
  // A download stops when its call does (the page gave up on it, or the page is gone).
  const response = await fetch(url, { cache: "no-store", ...(ctx?.signal ? { signal: ctx.signal } : {}) });
  if (response.status === 404) throw new AkanNativeError("NOT_FOUND", `${url} not found`);
  if (!response.ok) throw new AkanNativeError("INTERNAL", `${url}: HTTP ${response.status}`);
  const tooBig = () => new AkanNativeError("INTERNAL", `${url} is larger than ${limit} bytes`);
  if (Number(response.headers.get("content-length") ?? 0) > limit) throw tooBig();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for await (const chunk of response.body ?? []) {
    chunks.push(chunk);
    received += chunk.length;
    if (received > limit) {
      void response.body?.cancel().catch(() => {});
      throw tooBig();
    }
    ctx?.emit("progress", { received, total: limit });
  }
  const out = new Uint8Array(received);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
};

// Releases per OS and CPU (`akan-native update publish`): an x64 app must never install an arm64 one.
export const releases = (c: UpdatesConfig) => `${c.url}/${c.platform}-${process.arch}`;

/** The v1 pair's manifest bytes, verified with the one key a v1 app trusts. */
export const fetchSigned = async (c: UpdatesConfig): Promise<Uint8Array> => {
  const base = `${releases(c)}/${c.channel}.json`;
  const manifest = await fetchBytes(base, MAX_MANIFEST);
  const signature = Buffer.from(
    new TextDecoder().decode(await fetchBytes(`${base}.sig`, MAX_SIGNATURE)).trim(),
    "base64",
  );
  if (!c.publicKey || !isUpdatePublicKey(c.publicKey) || !verifies(manifest, signature, c.publicKey))
    throw new AkanNativeError("INTERNAL", "the release signature does not match updates.publicKey");
  return manifest;
};

/** The manifest bytes of the v2 envelope and its signer, opened as a phone opens one (kernel.ts checkUpdateEnvelope). */
export const fetchEnvelope = async (
  u: Updater,
  c: UpdatesConfig,
  state: State,
): Promise<{ bytes: Uint8Array; signer: string }> => {
  const data = await fetchBytes(appManifestUrl(c.url, c.platform, process.arch, c.channel), MAX_ENVELOPE);
  let envelope: unknown;
  try {
    envelope = JSON.parse(new TextDecoder().decode(data));
  } catch {
    throw new AkanNativeError("INTERNAL", "the release envelope is not JSON");
  }
  const { manifest, keyId, signature } = (
    envelope && typeof envelope === "object" && !Array.isArray(envelope) ? envelope : {}
  ) as Record<string, unknown>;
  if (typeof manifest !== "string" || typeof keyId !== "string" || typeof signature !== "string")
    throw new AkanNativeError("INTERNAL", "the release envelope needs manifest, keyId and signature");
  const keys = ring(c);
  const opened = checkUpdateEnvelope(
    { manifest, keyId, signature },
    [...keys.keys()],
    state.revokedKeys ?? [],
    (bytes, sig, id) => {
      const key = keys.get(id);
      return key !== undefined && verifies(bytes, sig, key);
    },
  );
  if (opened.verdict === "open") return { bytes: opened.manifest, signer: keyId };
  const why = {
    untrusted: `is signed by ${keyId}, not a key of updates.publicKeys`,
    revoked: `is signed by ${keyId}, a key a release revoked`,
    encoding: "is not padded standard base64",
    "too-large": "holds a manifest larger than 1 MiB",
    signature: "has a signature that does not verify",
  }[opened.verdict];
  throw refused(u, "signature", claimedRelease(manifest, keyId), `the release envelope ${why}`);
};

export const fetchRelease = async (u: Updater, c: UpdatesConfig, state: State): Promise<Release> => {
  const v2 = c.protocol === 2;
  const { bytes, signer } = v2 ? await fetchEnvelope(u, c, state) : { bytes: await fetchSigned(c), signer: null };
  let m: Manifest;
  try {
    m = JSON.parse(new TextDecoder().decode(bytes)) as Manifest;
  } catch {
    throw new AkanNativeError("INTERNAL", "invalid release manifest: not JSON");
  }
  const hex = (s: unknown) => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);
  const named = { ...m, keyId: signer };
  if (
    m.schema !== (v2 ? 2 : 1) ||
    m.kind !== "app" ||
    m.app !== c.app ||
    m.platform !== c.platform ||
    m.arch !== process.arch ||
    m.channel !== c.channel ||
    (v2 && (m.target ?? null) !== (c.target ?? null))
  ) {
    throw refused(
      u,
      "manifest",
      named,
      "invalid release manifest: made for another app, platform, CPU, channel or target",
    );
  }
  if (
    typeof m.bundle !== "string" ||
    !isBundleId(m.bundle) ||
    !(m.sequence > 0) ||
    typeof m.build !== "number" ||
    !m.archive ||
    !hex(m.archive.sha256) ||
    !hex(m.archive.gzSha256) ||
    (m.server !== undefined && typeof m.server !== "boolean") ||
    (m.minimumOs !== undefined && typeof m.minimumOs !== "string") ||
    (m.revokeKeys !== undefined &&
      !(
        Array.isArray(m.revokeKeys) &&
        m.revokeKeys.length <= MAX_REVOKE_KEYS &&
        m.revokeKeys.every((id) => typeof id === "string" && isUpdateKeyId(id))
      )) ||
    (m.resetSequence !== undefined && typeof m.resetSequence !== "boolean")
  ) {
    throw refused(u, "manifest", named, "invalid release manifest");
  }
  const expiry = manifestExpiry(m.expiresAt, Date.now() / 1000);
  if (expiry === "invalid") throw refused(u, "manifest", named, "invalid release manifest: expiresAt");
  if (expiry === "expired")
    throw refused(
      u,
      "manifest",
      named,
      `the release manifest expired at ${m.expiresAt}: its server has to sign it again`,
    );
  return { m, signer };
};

/**
 * Whether a verified release is newer than what runs and was not failed before, whether it is the running build signed
 * again (`back`: a rollback this app needs no download for), and in v2 the keys its manifest newly
 * revokes, which bind whether or not it is newer (kernel.ts updateDecision).
 */
export const decide = (u: Updater, c: UpdatesConfig, { m, signer }: Release, state: State) => {
  //? This binary's own release runs even when no entry names it (an installer put it there, a rollback cleared it).
  const offered = m.build !== c.embeddedSequence && !state.failed.includes(m.bundle);
  if (signer === null) {
    const newer = m.sequence > runningSequence(u, c, state);
    return { newer: offered && newer, back: newer && m.build === c.embeddedSequence, revoke: [] };
  }
  const running = ifRunning(u, state.trial) ?? ifRunning(u, state.current);
  const decision = updateDecision({
    ring: [...ring(c).keys()],
    revoked: state.revokedKeys ?? [],
    signer,
    revokeKeys: m.revokeKeys ?? [],
    resetSequence: m.resetSequence === true,
    sequence: m.sequence,
    embedded: c.embeddedSequence,
    running: running ? { sequence: running.sequence, keyId: signerOf(c, running) } : null,
  });
  //? Never untrusted or revoked: the envelope was opened against the same ring and revocations.
  if (decision.kind !== "take" && decision.kind !== "stale")
    throw refused(
      u,
      "manifest",
      { ...m, keyId: signer },
      `invalid release manifest: key ${signer} may not revoke ${(m.revokeKeys ?? []).join(", ")}`,
    );
  const newer = decision.kind === "take";
  return { newer: offered && newer, back: newer && m.build === c.embeddedSequence, revoke: decision.revoke };
};
/** The channel went back to the build that runs: a download of a release published in between is not installed. */
export const dropWithdrawn = (u: Updater, m: Manifest) => {
  const state = readState(u);
  const { pending } = state;
  if (!pending || u.rollingBack || pending.sequence >= m.sequence) return;
  rmSync(dirname(pending.staged), { recursive: true, force: true });
  state.pending = undefined;
  writeState(u, state);
  console.warn(`[akan-native] updates: ${pending.bundle} was withdrawn; dropping the download`);
};
/** Keys a verified manifest revoked, for good; a download one of them signed goes with them. */
export const revokeKeys = (u: Updater, c: UpdatesConfig, keyIds: string[]) => {
  const state = readState(u);
  const added = keyIds.filter((id) => !state.revokedKeys?.includes(id));
  if (!added.length) return;
  state.revokedKeys = [...(state.revokedKeys ?? []), ...added];
  if (state.pending && added.includes(signerOf(c, state.pending))) {
    rmSync(dirname(state.pending.staged), { recursive: true, force: true });
    state.pending = undefined;
  }
  writeState(u, state);
  console.warn(`[akan-native] updates: revoked keys ${added.join(", ")}`);
};
export const patchFor = (u: Updater, m: Manifest, state: State) => {
  const tar = ifRunning(u, state.current)?.tar;
  return tar && existsSync(join(u.dir, "app", `${tar}.tar`)) ? m.patches?.find((p) => p.from === tar) : undefined;
};

export const checkRelease = async (u: Updater): Promise<UpdateCheck> => {
  const c = need(u);
  const release = await fetchRelease(u, c, readState(u));
  const { m } = release;
  const { newer, back, revoke } = decide(u, c, release, readState(u));
  //? A stale release's revocations bind too: an install whose own build is newer only ever checks.
  revokeKeys(u, c, revoke);
  if (back) dropWithdrawn(u, m);
  const state = readState(u);
  const olderMac = systemRefusal(u, m.minimumOs);
  const refusal =
    olderMac ?? (typeof m.server === "boolean" && u.installed ? serverRefusal(u, m.server, u.installed) : null);
  if (refusal && !u.refusalsTold.has(m.bundle)) {
    u.refusalsTold.add(m.bundle);
    console.warn(`[akan-native] updates: ${m.bundle}: ${refusal}`);
    if (newer && !olderMac) u.reports.record("failed", { ...m, keyId: release.signer }, "server");
  }
  const available = !refusal && newer && !u.rollingBack;
  return {
    available,
    bundle: m.bundle,
    version: m.version,
    sequence: m.sequence,
    downloadSize: available ? (patchFor(u, m, state)?.size ?? m.archive?.size ?? null) : null,
  } satisfies UpdateCheck;
};
