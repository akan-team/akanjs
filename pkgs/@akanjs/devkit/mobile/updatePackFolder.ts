import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { NativeEnv } from "akanjs";
import type { AppSigner, BundleInfo, UpdateManifest } from "akanjs/native/api";
import { tarCommand } from "akanjs/server/lifecycle/hostPlatform";
import { ExitCodeError } from "../util/exitCodeError";
import type { DesktopArch } from "./desktopBin";
import type { DesktopPlatform, MobilePlatform } from "./mobileTarget";
import type { NativeBuildApiModule } from "./nativeApi";

type PackedApp = Awaited<ReturnType<NativeBuildApiModule["packAppUpdate"]>>;
type PackedPhone = Awaited<ReturnType<NativeBuildApiModule["packUpdate"]>>;

export interface NativeUpdatePackCompat {
  /** The store build's bundle.json the pack was compared with. */
  against: string;
  compatible: boolean;
  problems: string[];
}

/** `<out>/pack.json`: what a signer needs of a pack, read instead of the log. */
export interface NativeUpdatePack {
  schema: 1;
  app: string;
  target: string;
  platform: MobilePlatform;
  env: NativeEnv;
  channel: string;
  appId: string;
  appVersion: string;
  nativeApi: string;
  /** bundle.json `web.hash`: the web files as served, the part of a bundle id that names its content. */
  webHash: string;
  /** bundle.json `web.publicEnvHash`: the AKAN_PUBLIC_* the page inlined, which the store build must share. */
  publicEnvHash?: string;
  files: number;
  size: number;
  /** The folder it was read from or packed to; pack.json leaves it out. */
  out: string;
  compat?: NativeUpdatePackCompat;
}

/**
 * `<out>/pack.json` of a desktop pack: what whoever signs it needs to know of the app in `app/`. Schema 2, so a reader
 * of a phone's pack refuses it by its number.
 */
export interface DesktopUpdatePack {
  schema: 2;
  kind: "app";
  /** The @akanjs/cli version that packed it. */
  cli?: string;
  builtAt: string;
  app: string;
  target: string;
  platform: DesktopPlatform;
  arch: DesktopArch;
  env: NativeEnv;
  /** The target's `updates.channel`; the signer decides the release's. */
  channel: string;
  appId: string;
  appVersion: string;
  /** The manifest's `build`: the packed app's own sequence, by which an installed copy knows a release is itself. */
  build: number;
  server: boolean;
  /** Who signed the app's files (not the update key); null for an app signed ad hoc or not at all. */
  signer: AppSigner | null;
  archive: { url: string; tarSha256: string; tarSize: number; gzSha256: string; gzSize: number };
  /** With --previous: the delta the manifest template names in `patches`. */
  patch?: { from: string; url: string; sha256: string; size: number };
  /** The folder it was packed to; pack.json leaves it out. */
  out: string;
}

//* The folder `akan pack-update` writes for a signer or Akan Cloud: the native build API writes `files/<sha256>`,
//* bundle.json and manifest.template.json, and akan writes pack.json and compat.json beside them.
export class UpdatePackFolder {
  static readonly packFile = "pack.json";
  static readonly compatFile = "compat.json";
  static readonly bundleFile = "bundle.json";
  static readonly templateFile = "manifest.template.json";
  static readonly filesDir = "files";
  static readonly #records = [
    UpdatePackFolder.templateFile,
    UpdatePackFolder.bundleFile,
    UpdatePackFolder.packFile,
    UpdatePackFolder.compatFile,
  ];
  static readonly #sha256 = /^[0-9a-f]{64}$/;

  /** akan's own records: a pack that fails must not leave the previous pack's behind for whoever reads the exit code. */
  static async clear(dir: string) {
    await Promise.all(
      [UpdatePackFolder.packFile, UpdatePackFolder.compatFile].map((name) => rm(path.join(dir, name), { force: true })),
    );
  }

  /** A pack read back from its folder wherever it was moved. */
  static async read(dir: string): Promise<NativeUpdatePack> {
    const pack = await UpdatePackFolder.#record(dir);
    if (pack.schema === 2 && pack.kind === "app")
      throw new Error(
        `${dir} holds a desktop app's pack, which whoever holds the update key signs with \`akan publish-update <app> --pack ${dir}\`; a phone's pack is read here.`,
      );
    if (pack.schema !== 1)
      throw new Error(
        `${dir}/${UpdatePackFolder.packFile} is schema ${String(pack.schema)}, and this akan reads schema 1.`,
      );
    return { ...(pack as NativeUpdatePack), out: path.resolve(dir) };
  }

  static async readApp(dir: string): Promise<DesktopUpdatePack> {
    const pack = await UpdatePackFolder.#record(dir);
    if (pack.schema === 1)
      throw new Error(
        `${dir} holds a phone's pack, which \`akan push-update --pack\` uploads; a desktop app's is signed here.`,
      );
    if (pack.schema !== 2 || pack.kind !== "app")
      throw new Error(
        `${dir}/${UpdatePackFolder.packFile} is schema ${String(pack.schema)}, and this akan reads schema 2.`,
      );
    return { ...(pack as DesktopUpdatePack), out: path.resolve(dir) };
  }

  static async #record(dir: string): Promise<{ schema?: unknown; kind?: unknown }> {
    const file = Bun.file(path.join(dir, UpdatePackFolder.packFile));
    if (!(await file.exists()))
      throw new Error(`${dir} holds no ${UpdatePackFolder.packFile}: give the folder \`akan pack-update\` wrote.`);
    return (await file.json()) as { schema?: unknown; kind?: unknown };
  }

  /** The record of a desktop app the native build API has just packed. */
  static async appPack(
    { manifest, signer, out }: PackedApp,
    of: Pick<DesktopUpdatePack, "app" | "target" | "platform" | "env" | "channel">,
  ): Promise<DesktopUpdatePack> {
    const { archive } = manifest;
    const [file] = manifest.files;
    if (!archive || !file || !manifest.arch || manifest.build === undefined)
      throw new Error(`The native build API packed no app archive for '${of.target}'.`);
    const [patch] = manifest.patches ?? [];
    const tool = (await Bun.file(path.join(import.meta.dir, "..", "package.json"))
      .json()
      .catch(() => null)) as { version?: string } | null;
    return {
      schema: 2,
      kind: "app",
      ...(tool?.version ? { cli: tool.version } : {}),
      builtAt: new Date().toISOString(),
      app: of.app,
      target: of.target,
      platform: of.platform,
      arch: manifest.arch,
      env: of.env,
      channel: of.channel,
      appId: manifest.app,
      appVersion: manifest.version,
      build: manifest.build,
      server: manifest.server === true,
      signer,
      archive: {
        url: archive.url,
        tarSha256: archive.sha256,
        tarSize: file.size,
        gzSha256: archive.gzSha256,
        gzSize: archive.size,
      },
      ...(patch ? { patch } : {}),
      out,
    };
  }

  /** The record of a phone's web bundle the native build API has just packed. */
  static async phonePack(
    { manifest, out }: PackedPhone,
    of: Pick<NativeUpdatePack, "app" | "target" | "platform" | "env" | "channel">,
  ): Promise<NativeUpdatePack> {
    const { web } = await UpdatePackFolder.readBundle(path.join(out, UpdatePackFolder.bundleFile));
    return {
      schema: 1,
      app: of.app,
      target: of.target,
      platform: of.platform,
      env: of.env,
      channel: of.channel,
      appId: manifest.app,
      appVersion: manifest.version,
      nativeApi: manifest.nativeApi ?? "",
      webHash: web.hash,
      ...(web.publicEnvHash ? { publicEnvHash: web.publicEnvHash } : {}),
      files: manifest.files.length,
      size: manifest.files.reduce((sum, file) => sum + file.size, 0),
      out,
    };
  }

  //? Without `out`: the record travels in the pack's archive, and the folder is wherever it is read from.
  static async write({ out, ...record }: NativeUpdatePack | DesktopUpdatePack) {
    await Bun.write(path.join(out, UpdatePackFolder.packFile), `${JSON.stringify(record, null, 2)}\n`);
  }

  static async writeCompat(pack: NativeUpdatePack, compat: NativeUpdatePackCompat) {
    pack.compat = compat;
    await Bun.write(path.join(pack.out, UpdatePackFolder.compatFile), `${JSON.stringify(compat, null, 2)}\n`);
  }

  /** The bundle.json a store build and a pack both carry. */
  static async readBundle(file: string): Promise<BundleInfo> {
    return (await Bun.file(file).json()) as BundleInfo;
  }

  //* Exit 2, not a thrown 1: a CI tells "this needs a new store build" apart from a pack that broke.
  static storeBuildVerdict({ out, compat }: Pick<NativeUpdatePack, "out" | "compat">, then?: string) {
    if (!compat || compat.compatible) return null;
    return new ExitCodeError(
      `The pack in ${out} needs a new store build; it differs from the one ${compat.against} came from:\n- ${compat.problems.join("\n- ")}${then ? `\n${then}` : ""}`,
      2,
    );
  }

  /** The pack as the tgz Akan Cloud takes: the files its manifest template lists, and the records beside them. */
  static async withArchive<T>(pack: NativeUpdatePack, use: (archive: string) => Promise<T>): Promise<T> {
    const { templateFile, filesDir } = UpdatePackFolder;
    const template = Bun.file(path.join(pack.out, templateFile));
    if (!(await template.exists()))
      throw new Error(`${pack.out} holds no ${templateFile}: give the folder \`akan pack-update\` wrote.`);
    const { files = [] } = (await template.json()) as Partial<UpdateManifest>;
    const hashes = [...new Set(files.map((file) => file.sha256))];
    if (!hashes.every((hash): hash is string => typeof hash === "string" && UpdatePackFolder.#sha256.test(hash)))
      throw new Error(`${pack.out}/${templateFile} lists a file whose sha256 is not 64 hex digits.`);
    const present = await Promise.all(
      UpdatePackFolder.#records.map((name) => Bun.file(path.join(pack.out, name)).exists()),
    );
    const entries = [
      ...UpdatePackFolder.#records.filter((_, idx) => present[idx]),
      ...hashes.map((hash) => `${filesDir}/${hash}`),
    ];
    const dir = await mkdtemp(path.join(os.tmpdir(), "akan-pack-"));
    try {
      //? files/ keeps every earlier pack's files (content-addressed), so the folder itself is not the pack; the names
      //? go on stdin, not argv, because a Windows command line holds 32 KiB.
      const tar = Bun.spawn([tarCommand(), "-czf", "pack.tgz", "-C", pack.out, "-T", "-"], {
        cwd: dir,
        stdin: new Blob([entries.map((entry) => `./${entry}\n`).join("")]),
        stdout: "ignore",
        stderr: "pipe",
      });
      const [code, stderr] = await Promise.all([tar.exited, new Response(tar.stderr).text()]);
      if (code !== 0) throw new Error(`tar of ${pack.out} failed: ${stderr.trim()}`);
      return await use(path.join(dir, "pack.tgz"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
