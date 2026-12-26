// Web bundle updates (UP-2) and app updates (UP-1): keys, signed manifests, local serving.
//
// Layout under the update URL (and `akan-native update publish`'s output folder):
//   <platform>/<channel>/<nativeApi>.json   a phone's web bundle (protocol v2): an UpdateEnvelope holding the
//                                           manifest's bytes, the signer's keyId and the signature, in one file
//   <platform>/files/<sha256>               web bundle files, content-addressed (unchanged files are shared)
//   <os>-<arch>/<channel>/app.json          a desktop app (UP-1, protocol v2): an UpdateEnvelope, as a phone's
//   <os>-<arch>/<channel>.json(.sig)        the same desktop release for apps built before protocol v2: the manifest
//                                           and its base64 signature, written only when signed with the first key
//   <os>-<arch>/app/<sha256>                desktop app archives
//   <os>-<arch>/<channel>/releases/<bundle>.json   every desktop envelope the folder signed, kept for
//                                           `update publish --republish`; no app reads them
//
// The whole manifest is signed, not only the artifact: Tauri signs the artifact and leaves the
// manifest open, then has to compare a signed version string to stop downgrades
// (tauri-plugins-workspace/plugins/updater/src/updater.rs:1661-1708). Here `sequence` inside the
// signed manifest must grow, so an old but validly signed bundle cannot be replayed. A phone binary
// reads only its own native API's envelope, so each binary generation on a channel takes its own fixes;
// a desktop manifest names its target, so one target's release cannot be served to another's apps.

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Platform } from "../../../core/src/index.ts";
import {
  checkUpdateEnvelope,
  isBundleId,
  isChannelName,
  isStrictBase64,
  isUpdateKeyId,
  isUpdatePublicKey,
  MAX_REVOKE_KEYS,
  MAX_UPDATE_MANIFEST,
  RESERVED_CHANNELS,
} from "../../../core/src/kernel.ts";
import { runtimeVersion } from "./boot.ts";
import { BUNDLE_FILE, readBundleInfo, webPath } from "./compat.ts";
import type { WebPages } from "./html.ts";
import { CliError } from "./log.ts";
import { akanNativeHome } from "./toolchains.ts";

export interface UpdatesConfig {
  /** Base URL of the update files, e.g. "https://example.com/updates". http:// only for localhost / 10.0.2.2 in dev builds. */
  url: string;
  /**
   * Raw 32-byte Ed25519 public keys, base64 (`akan-native update keygen` prints one): the keys a binary trusts, the
   * online signing key first and offline spares after it, since a key may revoke only keys listed before it. A desktop
   * app built before protocol v2 trusts the first.
   */
  publicKeys: string[];
  /**
   * keyIds every release revokes, kept in the config so a release published from another folder (a fresh CI checkout)
   * still revokes them. `akan-native update publish --revoke` starts a revocation. A build trusts none of them, though
   * publicKeys still lists them.
   */
  revokedKeys: string[];
  /**
   * The release target a desktop binary is built for (akan's native target): its manifests name it and the app takes
   * only its own, so a release signed for one target cannot be served to another's apps. null: the manifest names none.
   */
  target: string | null;
  /** Manifest name under <platform>/. Default "production". */
  channel: string;
  /** How long a newly applied bundle has to call notifyReady() before it is rolled back, ms. Default 10000. */
  readyTimeout: number;
  /** Where an app posts what became of each release (downloaded, applied, confirmed, rolled back, failed); null: no reports. */
  reportUrl: string | null;
  /** Desktop: false leaves checking, downloading and applying to the app; a phone always takes a web bundle itself. */
  automatic: boolean;
  /** Windows: uppercase SHA-1 thumbprints a release's Authenticode certificate must be one of. */
  windowsSigners?: string[];
  /** Seconds a manifest `update publish` signs stays good for; absent, manifests do not expire. */
  expiresIn?: number;
}

export interface UpdateFile {
  /** Relative path inside the bundle ("index.html", "icons/a.png", "env.runtime.json"). */
  path: string;
  sha256: string;
  size: number;
}

export type DesktopArch = "arm64" | "x64";

/** The CPU of the desktop apps this machine builds (cargo and bun build for the host). */
export function hostArch(): DesktopArch {
  if (process.arch === "arm64" || process.arch === "x64") return process.arch;
  throw new CliError(`desktop apps are built for arm64 or x64, not ${process.arch}`);
}

export interface UpdateManifest {
  /** 2 for a release in an UpdateEnvelope (a phone's web bundle, a desktop app); 1 for a desktop app's v1 pair. */
  schema: 1 | 2;
  kind: "web" | "app";
  app: string;
  platform: Platform;
  channel: string;
  /** Web bundles: the native API the bundle needs (UP-3); the app ignores bundles for another one. */
  nativeApi?: string;
  /** Grows with every release (seconds since the epoch at publish time); older or equal ones are ignored. */
  sequence: number;
  /** Directory-safe id of this release. */
  bundle: string;
  runtimeVersion: string;
  /** The app version (app updates) or the version the bundle was built with (web bundles). */
  version: string;
  files: UpdateFile[];
  /** App updates: embeddedSequence of the release's app (updates.json), so it knows it is that release. */
  build?: number;
  /** App updates: the CPU the app is built for. Releases live in `<os>-<arch>/`, and an app takes only its own. */
  arch?: DesktopArch;
  /** App updates: the .app as a gzip tar; `sha256` is the tar's (what deltas produce), `gzSha256` the download's. */
  archive?: { sha256: string; url: string; size: number; gzSha256: string };
  /** App updates: gzip deltas from earlier releases' tars (`from` = that tar's sha256). */
  patches?: { from: string; url: string; sha256: string; size: number }[];
  /** App updates: whether the app carries a server; an installed app refuses a release that differs from itself. */
  server?: boolean;
  /** macOS app updates: the first macOS the app opens on; an updater on an earlier one is offered nothing. */
  minimumOs?: string;
  /** App updates of schema 2: updates.target of the apps the release is for; absent when that is null. */
  target?: string;
  /** Schema 2: keyIds the app stops trusting for good; each listed before the signer's key in its updates.publicKeys. */
  revokeKeys?: string[];
  /** Schema 2: with a new revocation, compare this release with the binary's own bundle instead of the running one. */
  resetSequence?: boolean;
  /** Schema 2: Unix seconds after which apps refuse the manifest (updates.expiresIn). */
  expiresAt?: number;
}

/**
 * A phone's `<platform>/<channel>/<nativeApi>.json` or a desktop app's `<os>-<arch>/<channel>/app.json`: one object, so
 * a new manifest never meets an old signature.
 */
export interface UpdateEnvelope {
  /** The manifest's exact bytes, base64. */
  manifest: string;
  keyId: string;
  /** Ed25519 over the manifest bytes, base64. */
  signature: string;
}

/** Every file of a web bundle as the app serves it: its documents with the init script and CSP, public/, env.runtime.json. */
export function webFiles(
  webDir: string,
  pages: WebPages,
  env: Record<string, string>,
): { path: string; data: Uint8Array }[] {
  const files: { path: string; data: Uint8Array }[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else {
        const rel = webPath(webDir, path);
        files.push({
          path: rel,
          data: pages[rel] === undefined ? readFileSync(path) : new TextEncoder().encode(pages[rel]),
        });
      }
    }
  };
  walk(webDir);
  files.push({ path: "env.runtime.json", data: new TextEncoder().encode(JSON.stringify(env, null, 2)) });
  return files;
}

/** Writes a web bundle's files under `<out>/files/<sha256>` (content-addressed, so releases share them) and lists them. */
export function writeWebBundle(
  out: string,
  webDir: string,
  pages: WebPages,
  env: Record<string, string>,
): UpdateFile[] {
  mkdirSync(join(out, "files"), { recursive: true });
  return webFiles(webDir, pages, env).map(({ path, data }) => {
    const hash = sha256(data);
    const target = join(out, "files", hash);
    if (!existsSync(target)) writeFileSync(target, data);
    return { path, sha256: hash, size: data.length };
  });
}

/** A web bundle's manifest (UP-2), keys in the order `update publish` has always written them. */
export function webManifest(release: {
  app: { id: string; version: string };
  platform: Platform;
  channel: string;
  nativeApi: string;
  sequence: number;
  bundle: string;
  files: UpdateFile[];
  revokeKeys?: string[];
  resetSequence?: boolean;
}): UpdateManifest {
  return {
    schema: 2,
    kind: "web",
    app: release.app.id,
    platform: release.platform,
    channel: release.channel,
    nativeApi: release.nativeApi,
    sequence: release.sequence,
    bundle: release.bundle,
    runtimeVersion: runtimeVersion(),
    version: release.app.version,
    files: release.files,
    ...(release.revokeKeys?.length ? { revokeKeys: release.revokeKeys } : {}),
    ...(release.resetSequence ? { resetSequence: true } : {}),
  };
}

/** Refuses a channel no app could be configured for: it would be written but never taken. */
export function assertChannel(channel: string): void {
  if (isChannelName(channel)) return;
  if (RESERVED_CHANNELS.includes(channel))
    throw new CliError(`channel "${channel}" is a name the update folder already uses: name another`);
  throw new CliError(`channel "${channel}" is not a short lowercase name like "production" or "pilot"`);
}

export function validateUpdates(raw: unknown, problems: string[]): UpdatesConfig | null {
  if (raw === undefined) return null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    problems.push("updates must be an object like { url, publicKey }");
    return null;
  }
  const r = raw as Record<string, unknown>;
  //? The shells append `/<platform>/…` to the URL as text: a query or fragment would swallow the path.
  if (typeof r.url !== "string" || !/^https?:\/\/[^/?#][^?#]*$/.test(r.url))
    problems.push("updates.url must be an http(s) URL without a query or fragment");
  const publicKeys = updatePublicKeys(r, problems);
  const revokedKeys = updateRevokedKeys(r.revokedKeys, problems);
  if (r.channel !== undefined && (typeof r.channel !== "string" || !isChannelName(r.channel)))
    problems.push('updates.channel must be a short name like "production"');
  if (r.readyTimeout !== undefined && (typeof r.readyTimeout !== "number" || r.readyTimeout < 1000))
    problems.push("updates.readyTimeout must be a number of milliseconds >= 1000");
  const reportUrl = updateReportUrl(r.report, problems);
  if (r.target !== undefined && (typeof r.target !== "string" || !r.target || r.target.length > 100))
    problems.push("updates.target must be the name of the release target, 1 to 100 characters");
  if (r.automatic !== undefined && typeof r.automatic !== "boolean")
    problems.push("updates.automatic must be a boolean");
  const windowsSigners = updateWindowsSigners(r.windowsSigners, problems);
  if (
    r.expiresIn !== undefined &&
    (typeof r.expiresIn !== "number" || !Number.isInteger(r.expiresIn) || r.expiresIn < 3600)
  )
    problems.push("updates.expiresIn must be a whole number of seconds, at least 3600");
  for (const key of Object.keys(r))
    if (
      ![
        "url",
        "publicKey",
        "publicKeys",
        "revokedKeys",
        "channel",
        "readyTimeout",
        "report",
        "target",
        "automatic",
        "windowsSigners",
        "expiresIn",
      ].includes(key)
    )
      problems.push(`updates.${key} is not supported`);
  if (publicKeys?.every((key) => revokedKeys.includes(keyIdOf(key))))
    problems.push(
      "updates.revokedKeys revokes every key of updates.publicKeys: a phone built from it would trust none (add one with `akan-native update keygen`)",
    );
  if (typeof r.url !== "string" || !publicKeys) return null;
  return {
    url: withoutTrailingSlashes(r.url),
    publicKeys,
    revokedKeys,
    channel: (r.channel as string | undefined) ?? "production",
    readyTimeout: (r.readyTimeout as number | undefined) ?? 10_000,
    reportUrl,
    target: typeof r.target === "string" ? r.target : null,
    automatic: r.automatic !== false,
    ...(windowsSigners.length ? { windowsSigners } : {}),
    ...(typeof r.expiresIn === "number" ? { expiresIn: r.expiresIn } : {}),
  };
}

/** SHA-1 certificate thumbprints, as `Get-AuthenticodeSignature` and certmgr show them, spaces or colons allowed. */
function updateWindowsSigners(raw: unknown, problems: string[]): string[] {
  if (raw === undefined) return [];
  const thumbprints = Array.isArray(raw)
    ? raw.map((value) => (typeof value === "string" ? value.replace(/[\s:]/g, "").toUpperCase() : ""))
    : [];
  if (!Array.isArray(raw) || !raw.length || !thumbprints.every((value) => /^[0-9A-F]{40}$/.test(value))) {
    problems.push("updates.windowsSigners must list SHA-1 certificate thumbprints: 40 hex characters each");
    return [];
  }
  return [...new Set(thumbprints)];
}

function withoutTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === "/") end -= 1;
  return url.slice(0, end);
}

/** `report: { url }`, posted to as it is: the address is the receiver's, a path of its own included. */
function updateReportUrl(raw: unknown, problems: string[]): string | null {
  if (raw === undefined) return null;
  const url = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>).url : undefined;
  if (typeof url !== "string" || !/^https?:\/\/[^/?#][^#]*$/.test(url) || Object.keys(raw as object).length !== 1) {
    problems.push("updates.report must be { url } with an http(s) URL");
    return null;
  }
  return url;
}

/** keyIds, as `update keygen` prints them, each once, no more than a manifest may revoke. */
function updateRevokedKeys(raw: unknown, problems: string[]): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || !raw.every((id) => typeof id === "string" && isUpdateKeyId(id))) {
    problems.push("updates.revokedKeys must list keyIds: 16 lowercase hex characters, as `update keygen` prints them");
    return [];
  }
  if (new Set(raw).size !== raw.length) {
    problems.push("updates.revokedKeys lists a key twice");
    return [];
  }
  if (raw.length > MAX_REVOKE_KEYS) {
    problems.push(`updates.revokedKeys lists more than the ${MAX_REVOKE_KEYS} keys a manifest may revoke`);
    return [];
  }
  return raw as string[];
}

/** `publicKeys` (1–3, no repeats) or the one-key `publicKey`, never both. */
function updatePublicKeys(r: Record<string, unknown>, problems: string[]): string[] | null {
  if (r.publicKey !== undefined && r.publicKeys !== undefined) {
    problems.push("updates takes publicKey or publicKeys, not both");
    return null;
  }
  const keys = r.publicKeys ?? (r.publicKey === undefined ? undefined : [r.publicKey]);
  //? Strict, as iOS decodes it: a key Node and Android would take beside it leaves the iOS binary with no updates.
  const isKey = (key: unknown) =>
    typeof key === "string" && isStrictBase64(key) && Buffer.from(key, "base64").length === 32;
  if (!Array.isArray(keys) || keys.length < 1 || keys.length > 3 || !keys.every(isKey)) {
    problems.push(
      "updates.publicKeys must be 1 to 3 base64 Ed25519 public keys (akan-native update keygen), or publicKey one",
    );
    return null;
  }
  if (new Set(keys.map(keyIdOf)).size !== keys.length) {
    problems.push("updates.publicKeys lists a key twice");
    return null;
  }
  const unusable = (keys as string[]).filter((key) => !isUpdatePublicKey(key));
  if (unusable.length) {
    problems.push(
      `updates.publicKeys holds ${unusable.join(", ")}: a non-canonical or small-order Ed25519 point, which verifies signatures nobody made; replace it with a key \`akan-native update keygen\` prints`,
    );
    return null;
  }
  return keys as string[];
}

// ------------------------------------------------------------------ keys

/** What an envelope names its signer by: the first 8 bytes of the raw public key's SHA-256, in hex. */
export const keyIdOf = (publicKey: string) =>
  createHash("sha256").update(Buffer.from(publicKey, "base64")).digest().subarray(0, 8).toString("hex");

/** Where the signing key of an app lives: AKAN_NATIVE_UPDATE_KEY (a file path), else ~/.akan/native/keys/<app id>.update.key. */
export function updateKeyPath(appId: string, env: Record<string, string | undefined> = process.env): string {
  return env.AKAN_NATIVE_UPDATE_KEY ?? join(akanNativeHome(env), "keys", `${appId}.update.key`);
}

/** Creates the Ed25519 key pair; returns the public key for akan-native.config.ts. Never overwrites a key. */
export function generateUpdateKey(path: string): { publicKey: string; created: boolean } {
  if (existsSync(path)) return { publicKey: publicKeyOf(readPrivateKey(path)), created: false };
  const { privateKey } = generateKeyPairSync("ed25519");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  chmodSync(path, 0o600);
  return { publicKey: publicKeyOf(privateKey), created: true };
}

function readPrivateKey(path: string) {
  if (!existsSync(path)) throw new CliError(`no update signing key at ${path} (run \`akan-native update keygen\`)`);
  return createPrivateKey(readFileSync(path, "utf8"));
}

/** Raw 32 bytes, base64: the last 32 bytes of the SPKI DER. */
function publicKeyOf(privateKey: ReturnType<typeof createPrivateKey>): string {
  const der = createPublicKey(privateKey).export({ type: "spki", format: "der" });
  return der.subarray(der.length - 32).toString("base64");
}

/** The key at `keyPath` and where it sits in `publicKeys`, refused unless the apps were built to trust it. */
export function signingKey(keyPath: string, publicKeys: readonly string[]) {
  const key = readPrivateKey(keyPath);
  const publicKey = publicKeyOf(key);
  const index = publicKeys.indexOf(publicKey);
  if (index < 0) throw new CliError(`the key at ${keyPath} is not one of updates.publicKeys in akan-native.config.ts`);
  return { key, keyId: keyIdOf(publicKey), index };
}

/** A desktop app's base64 signature (protocol v1), with the key the app trusts: the first of updates.publicKeys. */
export function signManifest(bytes: Uint8Array, keyPath: string, publicKeys: readonly string[]): string {
  const { key, index } = signingKey(keyPath, publicKeys);
  if (index !== 0)
    throw new CliError(
      `a desktop app built before protocol v2 trusts the first of updates.publicKeys only, and the key at ${keyPath} is not it`,
    );
  return sign(null, bytes, key).toString("base64");
}

/** The envelope (protocol v2) of the manifest's exact bytes, signed with the key at `keyPath`, any key of `publicKeys`. */
export function sealManifest(bytes: Uint8Array, keyPath: string, publicKeys: readonly string[]): UpdateEnvelope {
  const { key, keyId } = signingKey(keyPath, publicKeys);
  return {
    manifest: Buffer.from(bytes).toString("base64"),
    keyId,
    signature: sign(null, bytes, key).toString("base64"),
  };
}

/**
 * The manifest bytes of an envelope, verified as a phone verifies it against `publicKeys` (minus `revoked`):
 * kernel.ts checkUpdateEnvelope. What it then decides (revocation, sequence) is kernel.ts updateDecision.
 */
export function openEnvelope(
  text: string,
  publicKeys: readonly string[],
  revoked: readonly string[] = [],
): { manifest: Uint8Array; keyId: string } {
  let envelope: unknown;
  try {
    envelope = JSON.parse(text);
  } catch {
    throw new CliError("the update envelope is not JSON");
  }
  const { manifest, keyId, signature } = (
    envelope && typeof envelope === "object" && !Array.isArray(envelope) ? envelope : {}
  ) as Partial<UpdateEnvelope>;
  if (typeof manifest !== "string" || typeof keyId !== "string" || typeof signature !== "string")
    throw new CliError("the update envelope needs manifest, keyId and signature");
  const keys = new Map(publicKeys.map((key) => [keyIdOf(key), key]));
  const opened = checkUpdateEnvelope({ manifest, keyId, signature }, [...keys.keys()], revoked, (bytes, sig, id) => {
    const key = keys.get(id);
    return key !== undefined && verifySignature(bytes, sig, key);
  });
  switch (opened.verdict) {
    case "open":
      return { manifest: opened.manifest, keyId };
    case "untrusted":
    case "revoked":
      throw new CliError(`the update envelope is signed by key ${keyId}, which is not trusted`);
    case "encoding":
      throw new CliError("the update envelope's manifest or signature is not padded standard base64");
    case "too-large":
      throw new CliError("the update envelope's manifest is larger than 1 MiB");
    case "signature":
      throw new CliError("the update envelope's signature does not verify");
  }
}

/** What whoever signs a pack decides: the rest of its manifest is the pack's `manifest.template.json`. */
export interface ManifestRelease {
  channel: string;
  /** Larger than every release the channel had; apps take no other. */
  sequence: number;
  /** A desktop app's defaults to `<version>-<sequence>`; a web bundle's is `<sequence>-<first 8 of web.hash>`. */
  bundle?: string;
  /** A desktop app: the deltas this release offers, instead of the template's. */
  patches?: NonNullable<UpdateManifest["patches"]>;
  revokeKeys?: readonly string[];
  resetSequence?: boolean;
  /** Unix seconds after which apps refuse the manifest. */
  expiresAt?: number;
}

/**
 * A pack's manifest template made the manifest of one release. Refuses what no app would take: a channel none could
 * be configured for, a sequence or a bundle id that is not one, a desktop sequence not past its app's build, a
 * revocation list a manifest may not hold.
 */
export function fillManifest(template: UpdateManifest, release: ManifestRelease): UpdateManifest {
  assertChannel(release.channel);
  const { sequence, revokeKeys = [], patches } = release;
  if (!Number.isSafeInteger(sequence) || sequence <= 0)
    throw new CliError(`a release's sequence is a positive whole number, not ${sequence}`);
  if (template.kind === "app" && typeof template.build === "number" && sequence <= template.build)
    throw new CliError(
      `a desktop release's sequence must be larger than its app's build (${template.build}), not ${sequence}`,
    );
  const bundle = release.bundle ?? (template.kind === "app" ? `${template.version}-${sequence}` : "");
  if (!isBundleId(bundle))
    throw new CliError(
      bundle
        ? `${JSON.stringify(bundle)} cannot name a release's bundle`
        : "a web bundle's release needs its bundle id: <sequence>-<the first 8 of bundle.json's web.hash>",
    );
  if (revokeKeys.length > MAX_REVOKE_KEYS || !revokeKeys.every(isUpdateKeyId))
    throw new CliError(`revokeKeys holds at most ${MAX_REVOKE_KEYS} keyIds, 16 hex digits each`);
  if (release.resetSequence && !revokeKeys.length)
    throw new CliError("resetSequence counts only in a release that revokes a key");
  if (patches && template.kind !== "app") throw new CliError("only a desktop app's release has patches");
  const { expiresAt } = release;
  if (expiresAt !== undefined && (!Number.isSafeInteger(expiresAt) || expiresAt <= 0))
    throw new CliError(`expiresAt is Unix seconds, not ${expiresAt}`);
  const {
    revokeKeys: _revokeKeys,
    resetSequence: _resetSequence,
    expiresAt: _expiresAt,
    ...rest
  } = { ...template, schema: 2 as const, channel: release.channel, sequence, bundle, ...(patches ? { patches } : {}) };
  return {
    ...rest,
    ...(revokeKeys.length ? { revokeKeys: [...revokeKeys].sort((a, b) => a.localeCompare(b)) } : {}),
    ...(release.resetSequence ? { resetSequence: true } : {}),
    ...(expiresAt === undefined ? {} : { expiresAt }),
  };
}

/** A manifest's exact bytes as `update publish` writes them: what the signature is over and the envelope holds. */
export function manifestBytes(manifest: UpdateManifest): Uint8Array {
  const bytes = new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`);
  if (bytes.length > MAX_UPDATE_MANIFEST)
    throw new CliError(`the manifest is ${bytes.length} bytes, and an app reads at most ${MAX_UPDATE_MANIFEST}`);
  return bytes;
}

/**
 * The envelope of manifest bytes signed elsewhere (a key service, a host that signs in process): `signature` is Ed25519
 * over `bytes` by the private half of `publicKey`, one of `publicKeys` (the config's `updates.publicKeys`). Verified as
 * an app verifies it before it is returned, so a key the apps do not trust, another key's signature, or one over other
 * bytes, is refused here and not by every installed app.
 */
export function updateEnvelope(
  bytes: Uint8Array,
  publicKey: string,
  signature: string | Uint8Array,
  publicKeys: readonly string[],
): UpdateEnvelope {
  if (!isUpdatePublicKey(publicKey)) throw new CliError("the public key is not a raw 32-byte Ed25519 key in base64");
  if (!Array.isArray(publicKeys))
    throw new CliError("updateEnvelope needs updates.publicKeys, the keys the apps trust");
  if (!publicKeys.includes(publicKey))
    throw new CliError(`key ${keyIdOf(publicKey)} is not one of updates.publicKeys: no app would open what it signs`);
  if (bytes.length > MAX_UPDATE_MANIFEST)
    throw new CliError(`the manifest is ${bytes.length} bytes, and an app reads at most ${MAX_UPDATE_MANIFEST}`);
  const raw =
    typeof signature !== "string"
      ? signature
      : isStrictBase64(signature)
        ? Buffer.from(signature, "base64")
        : new Uint8Array();
  if (raw.length !== 64 || !verifySignature(bytes, raw, publicKey))
    throw new CliError(`the signature is not key ${keyIdOf(publicKey)}'s over these manifest bytes`);
  return {
    manifest: Buffer.from(bytes).toString("base64"),
    keyId: keyIdOf(publicKey),
    signature: Buffer.from(raw).toString("base64"),
  };
}

/** Verifies like the apps do: raw public key, base64 signature over the exact manifest bytes. */
export function verifyManifest(bytes: Uint8Array, signature: string, publicKey: string): boolean {
  return verifySignature(bytes, Buffer.from(signature, "base64"), publicKey);
}

function verifySignature(bytes: Uint8Array, signature: Uint8Array, publicKey: string): boolean {
  if (!isUpdatePublicKey(publicKey)) return false;
  const spki = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(publicKey, "base64")]);
  return verify(null, bytes, createPublicKey({ key: spki, format: "der", type: "spki" }), signature);
}

export const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");

/**
 * updates.json in a native build (next to boot.json), read by the shell at launch and by the
 * updates plugin. `embeddedSequence` is the build time: a downloaded bundle older than the
 * binary's own is dropped when a new binary is installed (Capacitor drops its live-update path on
 * every new binary: capacitor/android/.../Bridge.java:429-455; here only when it is older).
 */
export const usesUpdates = (
  config: { updates: UpdatesConfig | null },
  plugins: { plugin: { manifest: { id: string } } }[],
) => config.updates !== null || plugins.some((p) => p.plugin.manifest.id === "updates");

export function updatesResource(
  updates: UpdatesConfig,
  app: { id: string; version: string },
  platform: Platform,
  nativeApi: string | undefined,
  dev: boolean,
  embeddedSequence = Math.floor(Date.now() / 1000),
): string {
  return JSON.stringify({
    app: app.id,
    version: app.version,
    platform,
    nativeApi: nativeApi ?? null,
    embeddedSequence,
    dev,
    url: updates.url,
    protocol: 2,
    publicKeys: updateRing(updates),
    //? A protocol v1 desktop app trusts only this key; a v2 one it installed names that release's signer by it.
    publicKey: updates.publicKeys[0],
    channel: updates.channel,
    readyTimeout: updates.readyTimeout,
    ...(updates.target && platform !== "ios" && platform !== "android" ? { target: updates.target } : {}),
    ...(updates.automatic === false && platform !== "ios" && platform !== "android" ? { automatic: false } : {}),
    ...(updates.windowsSigners?.length && platform === "windows" ? { windowsSigners: updates.windowsSigners } : {}),
    ...(updates.reportUrl && platform !== "web" ? { reportUrl: updates.reportUrl } : {}),
  });
}

/**
 * The keys a build trusts: updates.publicKeys without the revoked ones, so a fresh install trusts none of them before
 * its first release tells it. A manifest that revokes a key the binary does not hold is still taken.
 */
export const updateRing = (updates: Pick<UpdatesConfig, "publicKeys" | "revokedKeys">) =>
  updates.publicKeys.filter((key) => !updates.revokedKeys.includes(keyIdOf(key)));

/**
 * updates.json of a phone build, and the same facts in the build's bundle.json: a signer that registers the store build
 * checks the binary reads its URL and keys, and takes `embeddedSequence` as the floor every release must pass.
 */
export function writePhoneUpdates({
  updatesJson,
  outDir,
  updates,
  app,
  platform,
  nativeApi,
  dev,
}: {
  /** Where the binary reads updates.json. */
  updatesJson: string;
  /** The build folder, whose bundle.json records them too. */
  outDir: string;
  updates: UpdatesConfig;
  app: { id: string; version: string };
  platform: "ios" | "android";
  nativeApi: string | undefined;
  dev: boolean;
}): void {
  const embeddedSequence = Math.floor(Date.now() / 1000);
  writeFileSync(updatesJson, updatesResource(updates, app, platform, nativeApi, dev, embeddedSequence));
  const bundlePath = join(outDir, BUNDLE_FILE);
  if (!existsSync(bundlePath)) return;
  const info = readBundleInfo(bundlePath);
  info.updates = {
    protocol: 2,
    url: updates.url,
    channel: updates.channel,
    keyIds: updateRing(updates).map(keyIdOf),
    embeddedSequence,
    ...(updates.reportUrl ? { reportUrl: updates.reportUrl } : {}),
  };
  writeFileSync(bundlePath, `${JSON.stringify(info, null, 2)}\n`);
}
