// A signed release for @akanjs/native/plugins/updates (UP-1, UP-2) from a finished release build: `akan-native
// update publish` and the API's publishUpdate() both end here. The layout and its rules are in lib/updates.ts.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isOneOf } from "../../../core/src/args.ts";
import { DESKTOP_OSES, type DesktopOs, type Platform } from "../../../core/src/boot.ts";
import { errorMessage } from "../../../core/src/errors.ts";
import { appManifestUrl, isUpdateKeyId, MAX_REVOKE_KEYS, updateDecision } from "../../../core/src/kernel.ts";
import { assertSameServer, PACK_TEMPLATE, publishAppUpdate, publishedApp } from "../platforms/desktop-update.ts";
import { BUNDLE_FILE, readBundleInfo } from "./compat.ts";
import { currentSignal } from "./exec.ts";
import { CliError, log } from "./log.ts";
import type { BuildContext } from "./prepare.ts";
import {
  assertChannel,
  type DesktopArch,
  fillManifest,
  hostArch,
  keyIdOf,
  manifestBytes,
  openEnvelope,
  sealManifest,
  sha256,
  signingKey,
  signManifest,
  type UpdateEnvelope,
  updateKeyPath,
  type UpdateManifest,
  type UpdatesConfig,
  webManifest,
  writeWebBundle,
} from "./updates.ts";

export type ReleasePlatform = Exclude<Platform, "web">;

export interface PublishedRelease {
  /** `<out>/<os>-<arch>` for a desktop app, `<out>/<platform>` for a phone's web bundle. */
  dir: string;
  manifest: UpdateManifest;
  /** The envelope installed apps read: a desktop's `<dir>/<channel>/app.json`, a phone's `<dir>/<channel>/<nativeApi>.json`. */
  file: string;
}

/** The largest sequence published to `channel` in `dir`: a desktop's v1 `<channel>.json` and every `<channel>/*.json`. */
function publishedSequence(dir: string, channel: string): number | null {
  const sequences: unknown[] = [];
  const v1 = join(dir, `${channel}.json`);
  if (existsSync(v1)) sequences.push((JSON.parse(readFileSync(v1, "utf8")) as Partial<UpdateManifest>).sequence);
  const v2 = join(dir, channel);
  if (existsSync(v2))
    for (const name of readdirSync(v2).filter((name) => name.endsWith(".json"))) {
      const envelope = JSON.parse(readFileSync(join(v2, name), "utf8")) as Partial<UpdateEnvelope>;
      const manifest = JSON.parse(Buffer.from(envelope.manifest ?? "", "base64").toString("utf8") || "{}");
      sequences.push((manifest as Partial<UpdateManifest>).sequence);
    }
  const numbers = sequences.filter((sequence): sequence is number => typeof sequence === "number");
  return numbers.length ? Math.max(...numbers) : null;
}

/**
 * The publish time in seconds, and past every release of the channel in `dir`: apps take only a larger sequence, so a
 * clock behind the last publisher's would make this release look older to every one of them. A phone's native APIs
 * share one count, so a binary moving to the next generation never meets a smaller number.
 */
export function nextSequence(dir: string, channel: string, now = Math.floor(Date.now() / 1000)): number {
  const previous = publishedSequence(dir, channel);
  if (previous === null || previous < now) return now;
  if (previous > now)
    log.warn(
      `the ${channel} release already here has sequence ${previous}, later than this computer's clock (${now}): publishing as ${previous + 1}. Check the clock of the computer that publishes.`,
    );
  return previous + 1;
}

/** `<out>/<os>-<arch>` for a desktop release (the arch it was built for), `<out>/<platform>` for a phone's web bundle. */
export function releaseDir(out: string, platform: ReleasePlatform, arch?: DesktopArch): string {
  const desktop = platform === "macos" || platform === "windows" || platform === "linux";
  return join(out, desktop ? `${platform}-${arch ?? hostArch()}` : platform);
}

/** Refuses before the build a desktop release the apps of its channel would refuse for its server (assertSameServer). */
export function assertServerOfChannel(
  config: { desktop?: { server?: unknown } },
  platform: ReleasePlatform,
  out: string,
  channel: string,
  arch?: DesktopArch,
): void {
  if (platform === "macos" || platform === "windows" || platform === "linux")
    assertSameServer(releaseDir(out, platform, arch), channel, !!config.desktop?.server);
}

/** Refuses before the build a release that could not be signed: no key on this machine, or another app's. */
export function assertSigningKey(config: { app: { id: string }; updates?: { publicKeys: string[] } | null }): void {
  if (!config.updates)
    throw new CliError("akan-native.config.ts has no updates: { url, publicKeys } (run `akan-native update keygen`)");
  signingKey(updateKeyPath(config.app.id), config.updates.publicKeys);
}

/**
 * What the envelopes of `channel` in `dir` revoke, as an app with `publicKeys` takes it: from an envelope that verifies,
 * by a signer allowed to and not itself revoked. A file that does not verify revokes nothing, or a stray or forged one
 * would have the next publish sign its revocation.
 */
function publishedRevocations(
  dir: string,
  channel: string,
  publicKeys: readonly string[],
  live: LiveRelease | null,
): string[] {
  const folder = join(dir, channel);
  const ring = publicKeys.map(keyIdOf);
  const signed: { keyId: string; revokeKeys: string[] }[] = [];
  const add = (keyId: string, { revokeKeys = [] }: { revokeKeys?: unknown }) => {
    if (
      Array.isArray(revokeKeys) &&
      revokeKeys.length <= MAX_REVOKE_KEYS &&
      revokeKeys.every((id: unknown) => typeof id === "string" && isUpdateKeyId(id))
    )
      signed.push({ keyId, revokeKeys });
  };
  if (live) add(live.keyId, live.manifest);
  const names = existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith(".json")) : [];
  for (const name of names) {
    try {
      const { manifest, keyId } = openEnvelope(readFileSync(join(folder, name), "utf8"), publicKeys);
      add(keyId, JSON.parse(new TextDecoder().decode(manifest)) as { revokeKeys?: unknown });
    } catch (error) {
      log.warn(`${join(folder, name)}: ${errorMessage(error)}; what it revokes is not carried on`);
    }
  }
  const revoked: string[] = [];
  //? Later keys first: a key revoked by one after it revokes nothing itself.
  for (const { keyId, revokeKeys } of signed.sort((a, b) => ring.indexOf(b.keyId) - ring.indexOf(a.keyId))) {
    const { kind } = updateDecision({
      ring,
      revoked,
      signer: keyId,
      revokeKeys,
      resetSequence: false,
      sequence: 1,
      embedded: 0,
      running: null,
    });
    if (kind === "take") revoked.push(...revokeKeys.filter((id) => !revoked.includes(id)));
  }
  return revoked.sort((a, b) => a.localeCompare(b));
}

export interface RevocationRequest {
  /** keyIds of updates.publicKeys this release starts revoking (`update publish --revoke`). */
  revoke?: readonly string[];
  /** With a revocation, an app compares the release with its own build instead of the running release. */
  resetSequence?: boolean;
}

/** The release a channel's feed serves now, its envelope verified. */
export interface LiveRelease {
  manifest: UpdateManifest;
  keyId: string;
  url: string;
}

interface RevocationConfig {
  app: { id: string };
  updates?: { publicKeys: string[]; revokedKeys?: readonly string[] } | null;
}

/**
 * The revokeKeys and resetSequence of a release of `channel` under `out`: updates.revokedKeys, what the channel's
 * releases (and the `live` one) revoke, and `revoke`, since an app that never saw a revocation (a new install, cleared data) learns it only
 * from a later manifest. Refuses a `revoke` the ring does not hold, more keys than a manifest may revoke, a reset that
 * revokes nothing, and a signing key the release revokes or that is listed before a key it revokes: every app would
 * refuse that manifest, since a key may revoke only keys listed before it.
 */
export function releaseRevocations(
  config: RevocationConfig,
  platform: ReleasePlatform,
  out: string,
  channel: string,
  { revoke = [], resetSequence = false }: RevocationRequest = {},
  arch?: DesktopArch,
  live: LiveRelease | null = null,
): { revokeKeys: string[]; resetSequence: boolean } {
  if (!config.updates) return { revokeKeys: [], resetSequence: false };
  const { publicKeys, revokedKeys: listed = [] } = config.updates;
  const ring = publicKeys.map(keyIdOf);
  const unknown = revoke.filter((id) => !ring.includes(id));
  if (unknown.length)
    throw new CliError(`--revoke ${unknown.join(", ")}: updates.publicKeys holds ${ring.join(", ")} only`);
  const dir = releaseDir(out, platform, arch);
  const published = publishedRevocations(dir, channel, publicKeys, live);
  const revokeKeys = [...new Set([...listed, ...published, ...revoke])].sort((a, b) => a.localeCompare(b));
  if (revokeKeys.length > MAX_REVOKE_KEYS)
    throw new CliError(
      `the release would revoke ${revokeKeys.length} keys, more than the ${MAX_REVOKE_KEYS} a manifest may`,
    );
  if (resetSequence && !revokeKeys.length)
    throw new CliError("--reset-sequence counts only in a release that revokes a key: pass --revoke");
  if (!revokeKeys.length) return { revokeKeys, resetSequence };
  const keyPath = updateKeyPath(config.app.id);
  const signer = signingKey(keyPath, publicKeys).keyId;
  const { kind } = updateDecision({
    ring,
    revoked: [],
    signer,
    revokeKeys,
    resetSequence: false,
    sequence: 1,
    embedded: 0,
    running: null,
  });
  if (kind !== "self-revoke" && kind !== "revoke-later") return { revokeKeys, resetSequence };
  const origin = (id: string) =>
    revoke.includes(id)
      ? "--revoke"
      : listed.includes(id)
        ? "updates.revokedKeys"
        : `the ${channel} releases in ${dir}${live ? ` or at ${live.url}` : ""}`;
  const blocking =
    kind === "self-revoke" ? [signer] : revokeKeys.filter((id) => ring.indexOf(id) > ring.indexOf(signer));
  const named = blocking.map((id) => `${id} (${origin(id)})`).join(", ");
  const position =
    kind === "self-revoke"
      ? "the key it would be signed with"
      : `listed after ${signer}, the key it would be signed with`;
  const next = ring[Math.max(...revokeKeys.map((id) => ring.indexOf(id))) + 1];
  const advice = next
    ? `sign with ${next}, the key listed after every key it revokes (AKAN_NATIVE_UPDATE_KEY names its key file)`
    : "no key of updates.publicKeys is listed after every key it revokes, so the apps need a new binary with another key";
  throw new CliError(
    `the release revokes ${named}, ${position} (${keyPath}), and a key revokes only keys listed before it in updates.publicKeys: ${advice}`,
  );
}

/**
 * A revocation only the release's folder or `--revoke` carries ends with a publish from another folder (a fresh CI
 * checkout), and one of a key the ring does not hold reaches only binaries built with another ring.
 */
function warnRevocations(
  updates: { publicKeys: string[]; revokedKeys?: readonly string[] },
  revokeKeys: string[],
): void {
  const listed = updates.revokedKeys ?? [];
  const unlisted = revokeKeys.filter((id) => !listed.includes(id));
  if (unlisted.length)
    log.warn(
      `this release revokes ${unlisted.join(", ")}, which updates.revokedKeys does not list: add ${unlisted.length > 1 ? "them" : "it"}, or a release published from another folder stops revoking ${unlisted.length > 1 ? "them" : "it"}`,
    );
  const ring = updates.publicKeys.map(keyIdOf);
  const elsewhere = listed.filter((id) => !ring.includes(id));
  if (elsewhere.length)
    log.warn(
      `updates.revokedKeys lists ${elsewhere.join(", ")}, which updates.publicKeys does not hold: only binaries built with an earlier ring act on ${elsewhere.length > 1 ? "them" : "it"}`,
    );
}

/**
 * `<channel>.json` and its `.sig` land together, the signature first: an app that reads a manifest beside another
 * one's signature refuses every release until the next publish.
 */
function writeSigned(dir: string, channel: string, bytes: Uint8Array, signature: string): void {
  const json = join(dir, `${channel}.json`);
  writeFileSync(`${json}.tmp`, bytes);
  writeFileSync(`${json}.sig.tmp`, signature);
  renameSync(`${json}.sig.tmp`, `${json}.sig`);
  renameSync(`${json}.tmp`, json);
}

/** A phone's envelope replaces the last one in a single rename, so no reader meets half of either. */
function writeEnvelope(dir: string, channel: string, nativeApi: string, envelope: UpdateEnvelope): string {
  const file = join(dir, channel, `${nativeApi}.json`);
  mkdirSync(join(dir, channel), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(envelope)}\n`);
  renameSync(`${file}.tmp`, file);
  return file;
}

/** Where a desktop release's envelope stays once a later one took its place: what `--republish <bundle>` signs again. */
const keptEnvelope = (dir: string, channel: string, bundle: string) => join(dir, channel, "releases", `${bundle}.json`);

/**
 * Signs `manifest` and writes its envelope. A desktop release (`legacy`: the same release as schema 1) also gets the
 * v1 pair when signed with the first key, the only one an app built before protocol v2 trusts: that is how such an app
 * takes a binary that reads envelopes. Its envelope is kept under releases/ too.
 */
function writeRelease(
  dir: string,
  channel: string,
  manifest: UpdateManifest,
  legacy: UpdateManifest | null,
  { publicKeys }: Pick<UpdatesConfig, "publicKeys">,
  keyPath: string,
): string {
  mkdirSync(dir, { recursive: true });
  const envelope = sealManifest(manifestBytes(manifest), keyPath, publicKeys);
  const file = writeEnvelope(dir, channel, legacy ? "app" : (manifest.nativeApi ?? ""), envelope);
  if (!legacy) return file;
  const kept = keptEnvelope(dir, channel, manifest.bundle);
  mkdirSync(join(kept, ".."), { recursive: true });
  writeFileSync(kept, `${JSON.stringify(envelope)}\n`);
  const { index, keyId } = signingKey(keyPath, publicKeys);
  if (index === 0) {
    const v1 = manifestBytes(legacy);
    writeSigned(dir, channel, v1, `${signManifest(v1, keyPath, publicKeys)}\n`);
  } else
    log.warn(
      `this release is signed with ${keyId}, not the first of updates.publicKeys: desktop apps built before protocol v2 trust only that key, so they do not see it`,
    );
  return file;
}

/** Writes the release of `artifact` (the app a release build made) and its envelope under `out`. */
export async function publishRelease(
  ctx: BuildContext,
  platform: ReleasePlatform,
  artifact: string,
  out: string,
  channel: string,
  request: RevocationRequest = {},
): Promise<PublishedRelease> {
  const { config } = ctx.project;
  if (!config.updates)
    throw new CliError("akan-native.config.ts has no updates: { url, publicKeys } (run `akan-native update keygen`)");
  const desktop = platform === "macos" || platform === "windows" || platform === "linux" ? platform : null;
  // A desktop app runs on one CPU: x64 and arm64 releases of the same OS live side by side.
  const dir = releaseDir(out, platform, ctx.arch);
  assertChannel(channel);
  assertSigningKey(config);
  const { revokeKeys, resetSequence } = releaseRevocations(config, platform, out, channel, request, ctx.arch);
  warnRevocations(config.updates, revokeKeys);
  const keyPath = updateKeyPath(config.app.id);
  const sequence = nextSequence(dir, channel);

  let manifest: UpdateManifest;
  let legacy: UpdateManifest | null = null;
  let leftovers: string[] = [];
  if (desktop) {
    ({ manifest: legacy, leftovers } = await publishAppUpdate(ctx, desktop, artifact, dir, channel, sequence));
    const { target } = config.updates;
    manifest = {
      ...legacy,
      schema: 2,
      ...(target ? { target } : {}),
      ...(revokeKeys.length ? { revokeKeys } : {}),
      ...(resetSequence ? { resetSequence: true } : {}),
    };
  } else {
    const info = readBundleInfo(join(ctx.outDir, BUNDLE_FILE));
    manifest = webManifest({
      app: config.app,
      platform,
      channel,
      nativeApi: info.nativeApi.hash,
      sequence,
      bundle: `${sequence}-${info.web.hash.slice(0, 8)}`,
      files: writeWebBundle(dir, ctx.webDir, ctx.pages, ctx.env),
      revokeKeys,
      resetSequence,
    });
  }
  const { expiresIn } = config.updates;
  if (expiresIn) manifest = { ...manifest, expiresAt: Math.floor(Date.now() / 1000) + expiresIn };
  const file = writeRelease(dir, channel, manifest, legacy, config.updates, keyPath);
  for (const leftover of leftovers) rmSync(leftover, { force: true });
  return { dir, manifest, file };
}

/** The bundle id an envelope file claims, unverified; undefined when it is no envelope. */
function claimedBundle(file: string): string | undefined {
  try {
    const { manifest } = JSON.parse(readFileSync(file, "utf8")) as Partial<UpdateEnvelope>;
    return (JSON.parse(Buffer.from(manifest ?? "", "base64").toString("utf8")) as Partial<UpdateManifest>).bundle;
  } catch {
    return undefined;
  }
}

/** The envelope of `bundle` in `dir`: the one kept at its publish, or a channel's newest when it is that release. */
function publishedEnvelope(dir: string, channel: string, bundle: string): string | null {
  const others = existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && entry.name !== channel)
        .map((entry) => entry.name)
    : [];
  for (const name of [channel, ...others]) {
    const kept = keptEnvelope(dir, name, bundle);
    if (existsSync(kept)) return kept;
    const newest = join(dir, name, "app.json");
    if (claimedBundle(newest) === bundle) return newest;
  }
  return null;
}

async function fromFeed(url: string, missing: string, hint = ""): Promise<Response> {
  log.info(`${missing}: fetching ${url}`);
  const signal = currentSignal();
  const response = await fetch(url, { signal }).catch((error: unknown) => {
    if (signal?.aborted) throw error;
    throw new CliError(
      `${missing}, and ${url} could not be read: ${error instanceof Error ? error.message : String(error)}`,
    );
  });
  if (!response.ok) throw new CliError(`${missing}, and ${url} answered ${response.status}${hint}`);
  return response;
}

//? A fresh checkout has no updates folder, and CI is one: an upload sends the kept envelope beside the release, so the
//? feed answers for it. It is opened against the trusted keys like a local one.
async function feedEnvelope(dir: string, feed: string, channel: string, bundle: string): Promise<string> {
  const hint = `: --republish signs again a release this target published (${join(dir, channel, "releases")} keeps their envelopes, and an upload sends them)`;
  const url = `${feed}/${channel}/releases/${bundle}.json`;
  return await (await fromFeed(url, `${dir} holds no release ${bundle}`, hint)).text();
}

/**
 * The release `channel` serves at `feed`, null when it serves none: another computer may have published after `dir` did.
 * One that cannot be read is only warned about when the release to sign was in `dir`, and refused when that came from
 * the feed: nothing here then knows the channel's last sequence or the keys it revokes.
 */
async function liveRelease(
  { app, updates }: { app: { id: string }; updates: UpdatesConfig },
  platform: DesktopOs,
  arch: DesktopArch,
  channel: string,
  dir: string,
  local: boolean,
): Promise<LiveRelease | null> {
  const url = appManifestUrl(updates.url, platform, arch, channel);
  const signal = currentSignal();
  try {
    const response = await fetch(url, { signal });
    //? S3 answers 403 for a key that is not there when the reader may not list the bucket.
    if (response.status === 404 || response.status === 403) {
      log.info(`${url} answered ${response.status}: the feed has no ${channel} release yet`);
      return null;
    }
    if (!response.ok) throw new CliError(`it answered ${response.status}`);
    const opened = openEnvelope(await response.text(), updates.publicKeys);
    const manifest = JSON.parse(new TextDecoder().decode(opened.manifest)) as UpdateManifest;
    if (
      manifest.kind !== "app" ||
      manifest.app !== app.id ||
      manifest.platform !== platform ||
      manifest.arch !== arch ||
      manifest.channel !== channel ||
      !Number.isFinite(manifest.sequence)
    )
      throw new CliError(`it is not a ${platform} ${arch} release of ${app.id} for ${channel}`);
    return { manifest, keyId: opened.keyId, url };
  } catch (error) {
    if (signal?.aborted) throw error;
    const why = `the channel's live release could not be read from ${url} (${error instanceof Error ? error.message : String(error)})`;
    if (!local)
      throw new CliError(
        `${why}: its sequence and the keys it revokes are not known on this computer, so nothing was signed`,
      );
    log.warn(`${why}: going by ${dir}, so apps refuse this release if another computer published a later one since`);
    return null;
  }
}

/** The archive a manifest names, in `dir` or else fetched there from the feed, refused unless it is the one named. */
async function releaseArchive(dir: string, feed: string, archive: NonNullable<UpdateManifest["archive"]>) {
  const file = join(dir, archive.url);
  if (!existsSync(file)) {
    const url = `${feed}/${archive.url}`;
    const bytes = await (await fromFeed(url, `${file} is not here`)).bytes();
    if (sha256(bytes) !== archive.gzSha256) throw new CliError(`${url} is not the archive the release names`);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, bytes);
    return;
  }
  if (sha256(readFileSync(file)) !== archive.gzSha256)
    throw new CliError(`${file} is not the archive the release names: nothing was signed`);
}

/**
 * Signs a desktop release this folder published again, as its channel's newest: the same archive under a new sequence
 * and bundle id, with no patch. Every app of the channel on another build takes it whole, one on a later build too,
 * which is how a release is rolled back. The archive is the one in `out`, or fetched from updates.url when it is gone.
 * The channel's live release there says what the new one must be newer than, still revoke, and carry a server or not.
 */
export async function republishRelease(
  project: { config: { app: { id: string }; updates?: UpdatesConfig | null } },
  platform: DesktopOs,
  bundle: string,
  out: string,
  channel: string,
  request: RevocationRequest = {},
  arch: DesktopArch = hostArch(),
): Promise<PublishedRelease & { from: UpdateManifest }> {
  const { config } = project;
  if (!config.updates)
    throw new CliError("akan-native.config.ts has no updates: { url, publicKeys } (run `akan-native update keygen`)");
  const { updates } = config;
  const dir = releaseDir(out, platform, arch);
  const feed = `${updates.url}/${platform}-${arch}`;
  assertChannel(channel);
  assertSigningKey(config);
  if (!/^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(bundle))
    throw new CliError(`--republish takes a release's bundle id (<version>-<sequence>), not ${JSON.stringify(bundle)}`);
  const kept = publishedEnvelope(dir, channel, bundle);
  const envelope = kept ?? `${feed}/${channel}/releases/${bundle}.json`;
  const text = kept ? readFileSync(kept, "utf8") : await feedEnvelope(dir, feed, channel, bundle);
  const opened = openEnvelope(text, updates.publicKeys, updates.revokedKeys);
  const from = JSON.parse(new TextDecoder().decode(opened.manifest)) as UpdateManifest;
  const { archive } = from;
  if (from.bundle !== bundle || from.kind !== "app" || from.app !== config.app.id || !archive)
    throw new CliError(`${envelope} is not release ${bundle} of ${config.app.id}`);
  if (from.platform !== platform || from.arch !== arch)
    throw new CliError(`${envelope} is a ${from.platform} ${from.arch} release, not a ${platform} ${arch} one`);
  //? Its archive's app holds the target it was built for, and refuses a later release naming another one.
  if ((from.target ?? null) !== (updates.target ?? null))
    throw new CliError(
      `${envelope} was built for target ${JSON.stringify(from.target ?? null)}, not ${JSON.stringify(updates.target ?? null)}: the app it holds would refuse every later release`,
    );
  if (typeof from.server === "boolean") assertSameServer(dir, channel, from.server);
  const live = await liveRelease({ app: config.app, updates }, platform, arch, channel, dir, !!kept);
  if (
    typeof from.server === "boolean" &&
    typeof live?.manifest.server === "boolean" &&
    live.manifest.server !== from.server
  )
    throw new CliError(
      `the ${channel} release at ${live.url} (${live.manifest.bundle}) carries ${from.server ? "no server and this one does" : "a server and this one does not"}, and installed apps refuse a release that differs: sign it for another channel`,
    );
  const { revokeKeys, resetSequence } = releaseRevocations(config, platform, out, channel, request, arch, live);
  warnRevocations(updates, revokeKeys);
  await releaseArchive(dir, feed, archive);
  //? This computer's clock may be behind the ones that published the live release and the release it signs again.
  const sequence = Math.max(nextSequence(dir, channel), from.sequence + 1, (live?.manifest.sequence ?? 0) + 1);
  const { target: _target, revokeKeys: _revoked, resetSequence: _reset, expiresAt: _expires, ...rest } = from;
  const legacy: UpdateManifest = {
    ...rest,
    schema: 1,
    channel,
    sequence,
    bundle: `${from.version}-${sequence}`,
    patches: [],
  };
  const manifest: UpdateManifest = {
    ...legacy,
    schema: 2,
    ...(updates.target ? { target: updates.target } : {}),
    ...(revokeKeys.length ? { revokeKeys } : {}),
    ...(resetSequence ? { resetSequence: true } : {}),
    ...(updates.expiresIn ? { expiresAt: Math.floor(Date.now() / 1000) + updates.expiresIn } : {}),
  };
  const file = writeRelease(dir, channel, manifest, legacy, updates, updateKeyPath(config.app.id));
  return { dir, manifest, file, from };
}

type AppPack = UpdateManifest & {
  platform: DesktopOs;
  arch: DesktopArch;
  archive: NonNullable<UpdateManifest["archive"]>;
};

export function readAppPack(pack: string): AppPack {
  const file = join(pack, PACK_TEMPLATE);
  if (!existsSync(file))
    throw new CliError(`${pack} holds no ${PACK_TEMPLATE}: give the folder the desktop pack wrote`);
  let template: Partial<UpdateManifest>;
  try {
    template = JSON.parse(readFileSync(file, "utf8")) as Partial<UpdateManifest>;
  } catch {
    throw new CliError(`${file} is not JSON`);
  }
  const { archive, files = [], patches = [] } = template;
  const shaped =
    template.kind === "app" &&
    isOneOf(DESKTOP_OSES, template.platform) &&
    (template.arch === "arm64" || template.arch === "x64") &&
    typeof template.app === "string" &&
    typeof template.version === "string" &&
    archive &&
    /^app\/[0-9a-f]{64}\.tar\.gz$/.test(archive.url) &&
    files.length === 1 &&
    files[0]?.sha256 === archive.sha256 &&
    patches.every(({ url }) => /^app\/[0-9a-f]{64}-[0-9a-f]{64}\.delta\.gz$/.test(url));
  if (!shaped) throw new CliError(`${file} is not a desktop app's pack`);
  return template as AppPack;
}

function packFile(pack: string, url: string, sha: string, size: number) {
  const file = join(pack, url);
  if (!existsSync(file)) throw new CliError(`${file} is missing: give the whole folder the desktop pack wrote`);
  const bytes = readFileSync(file);
  if (bytes.length !== size || sha256(bytes) !== sha)
    throw new CliError(`${file} is not the file the pack's manifest names: nothing was signed`);
  return bytes;
}

export async function signPackRelease(
  project: { config: { app: { id: string }; updates?: UpdatesConfig | null } },
  pack: string,
  out: string,
  channel: string,
  request: RevocationRequest = {},
): Promise<PublishedRelease> {
  const { config } = project;
  if (!config.updates)
    throw new CliError("akan-native.config.ts has no updates: { url, publicKeys } (run `akan-native update keygen`)");
  const { updates } = config;
  const template = readAppPack(pack);
  const { platform, arch, archive } = template;
  if (template.app !== config.app.id)
    throw new CliError(`${pack} is a pack of ${template.app}, not of ${config.app.id}`);
  if ((template.target ?? null) !== (updates.target ?? null))
    throw new CliError(
      `${pack} was built for target ${JSON.stringify(template.target ?? null)}, not ${JSON.stringify(updates.target ?? null)}: the app it holds would refuse every later release`,
    );
  const dir = releaseDir(out, platform, arch);
  assertChannel(channel);
  assertSigningKey(config);
  if (typeof template.server === "boolean") assertSameServer(dir, channel, template.server);
  const { revokeKeys, resetSequence } = releaseRevocations(config, platform, out, channel, request, arch);
  warnRevocations(updates, revokeKeys);
  const gz = packFile(pack, archive.url, archive.gzSha256, archive.size);
  if (sha256(Bun.gunzipSync(gz)) !== archive.sha256)
    throw new CliError(`${join(pack, archive.url)} does not unpack to the app the pack's manifest names`);
  const patches = (template.patches ?? []).map((patch) => ({
    url: patch.url,
    bytes: packFile(pack, patch.url, patch.sha256, patch.size),
  }));
  const current = publishedApp(dir, channel)?.archive?.sha256;
  if (current && current !== archive.sha256 && !template.patches?.some(({ from }) => from === current))
    log.warn(
      `the ${channel} release in ${dir} is archive ${current.slice(0, 12)}, and the pack carries no delta from it: its apps download the whole archive (pack with --previous to send a delta)`,
    );
  for (const { url, bytes } of [{ url: archive.url, bytes: gz }, ...patches]) {
    const file = join(dir, url);
    if (resolve(file) === resolve(pack, url)) continue;
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, bytes);
  }
  const sequence = nextSequence(dir, channel);
  const manifest = fillManifest(template, {
    channel,
    sequence,
    revokeKeys,
    resetSequence,
    ...(updates.expiresIn ? { expiresAt: Math.floor(Date.now() / 1000) + updates.expiresIn } : {}),
  });
  const { target: _target, revokeKeys: _revoked, resetSequence: _reset, expiresAt: _expires, ...kept } = manifest;
  const legacy: UpdateManifest = { ...kept, schema: 1 };
  const file = writeRelease(dir, channel, manifest, legacy, updates, updateKeyPath(config.app.id));
  return { dir, manifest, file };
}
