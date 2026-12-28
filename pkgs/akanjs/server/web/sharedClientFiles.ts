import type { Logger } from "akanjs/common";
import type { CacheAdaptor } from "akanjs/service";
import { isOff } from "../assetHeaders";
import { DevSurfacePolicy } from "../routing/devSurfacePolicy";
import { ArtifactRouting } from "./artifactRouting";
import { type BuiltFileRoot, BuiltFiles } from "./builtFiles";
import { ClientFileSeal } from "./clientFileSeal";
import { type AnnouncedVersion, ClientFileShelf, type ShelfCache } from "./clientFileShelf";
import { WebRouteContext } from "./webRouteContext";

interface SharedClientFilesProps {
  cache: ShelfCache;
  seal: ClientFileSeal;
  artifactDir: string;
  logger: Pick<Logger, "debug" | "warn">;
  limits?: { versions: number; bytes: number };
}

/**
 * While two versions of an app run, a page of one asks a server of the other for its scripts. Each server puts the
 * client files of its build into the cache all of them share, and answers from there what its own build lacks.
 */
export class SharedClientFiles {
  //? A rolling deploy has two versions and one rolled back three; five are a busy day. An app's files take about 1 MB,
  //? so the bytes leave room for one many times as large, and are little beside the queue in a Redis of 256 MB.
  static readonly #most = { versions: 5, bytes: 32 * 1024 * 1024 };
  static readonly #startMs = 1_500;
  static readonly #lookMs = 10 * 60 * 1000;
  static readonly #renewMs = 50 * 60 * 1000;
  static readonly #retryMs = 5_000;
  //? A page none of whose files is left asks for twenty, six at a time, and loads again once all are answered: those that
  //? come together share a read, and none waits for its turn. Made-up names cost four small reads a second.
  static readonly #reads = { gatherMs: 5, atOnce: 8, everyMs: 250 };
  static readonly #slowMs = 250;
  static readonly #restMs = 1_000;

  readonly #shelf: ClientFileShelf;
  readonly #artifactDir: string;
  readonly #logger: SharedClientFilesProps["logger"];
  readonly #limits: { versions: number; bytes: number };
  readonly #told = new Set<string>();
  #holders = new Map<string, string[]>();
  /** When the names in memory were asked for. */
  #askedAt = Number.NEGATIVE_INFINITY;
  #nextReadAt = 0;
  /** Until then a cache that was slow or away is not asked again, and the names in memory answer. */
  #restsUntil = 0;
  #reading: Promise<void> | null = null;
  #timer: Timer | null = null;
  #failures = 0;
  #stopped = false;

  constructor({ cache, seal, artifactDir, logger, limits = SharedClientFiles.#most }: SharedClientFilesProps) {
    this.#shelf = new ClientFileShelf(cache, seal, (file) =>
      this.#tellOnce(
        `refused:${file?.version ?? ""}`,
        `${file?.name ?? "A version announced"} in the cache is not signed by a server of this app, and is not served`,
      ),
    );
    this.#artifactDir = artifactDir;
    this.#logger = logger;
    this.#limits = limits;
  }

  /** `null` in development, where `AKAN_CLIENT_FILES_SHARED` is off, and without the secret an app's servers share. */
  static of(
    cache: CacheAdaptor | undefined,
    logger: Logger,
    artifactDir = ArtifactRouting.dir(),
  ): SharedClientFiles | null {
    if (!cache || DevSurfacePolicy.isDevBuild() || isOff(process.env.AKAN_CLIENT_FILES_SHARED ?? "")) return null;
    const seal = ClientFileSeal.fromEnv();
    if (seal) return new SharedClientFiles({ cache, seal, artifactDir, logger });
    logger.debug("The client files are not shared with other versions of the app: JWT_SECRET is not set");
    return null;
  }

  /** Waits until the files are in the cache, but not for a cache that is slow or away. */
  async start() {
    await Promise.race([this.#keep(), Bun.sleep(SharedClientFiles.#startMs)]);
  }

  stop() {
    this.#stopped = true;
    if (this.#timer) clearTimeout(this.#timer);
  }

  async answer(req: Request, root: BuiltFileRoot, file: string): Promise<Response | null> {
    const name = `${root}/${file}`;
    try {
      for (const version of await this.#holdersOf(name)) {
        const shelved = await this.#shelf.read(version, name);
        if (!shelved) continue;
        return await WebRouteContext.shelvedFileResponse(req, shelved, BuiltFiles.headersOf(root, shelved.type));
      }
    } catch (error) {
      this.#logger.debug(`The cache did not say which version has ${name}: ${String(error)}`);
    }
    return null;
  }

  async #keep(): Promise<void> {
    try {
      await this.#putOwn();
      this.#failures = 0;
    } catch (error) {
      if (!this.#stopped && !this.#failures)
        this.#logger.warn(`The client files are not in the cache for other versions yet, trying on: ${String(error)}`);
      this.#failures += 1;
    }
    if (this.#stopped) return;
    const wait = this.#failures ? SharedClientFiles.#retryMs * 2 ** (this.#failures - 1) : SharedClientFiles.#lookMs;
    this.#timer = setTimeout(() => void this.#keep(), Math.min(wait, SharedClientFiles.#lookMs));
    this.#timer.unref();
  }

  async #putOwn() {
    const files = await BuiltFiles.list(this.#artifactDir);
    if (!files.length) return;
    const version = BuiltFiles.versionOf(files);
    const announced = await this.#readVersions();
    const own = announced.find((one) => one.version === version);
    if (own && Date.now() - own.at < SharedClientFiles.#renewMs && (await this.#shelf.holds(own))) return;
    const bytes = files.reduce((sum, { heldBytes }) => sum + heldBytes, 0);
    if (bytes > this.#limits.bytes)
      return this.#tellOnce(
        "size",
        `The client files are not shared with other versions of the app: they take ${SharedClientFiles.#megabytes(bytes)} MB, and at most ${SharedClientFiles.#megabytes(this.#limits.bytes)} MB are kept. Keep each visitor on one server while a new version is deployed`,
      );
    const put = await this.#shelf.put(version, files, () => this.#stopped);
    if (put) await this.#dropOldest([put, ...announced.filter((one) => one !== own)]);
  }

  async #dropOldest(versions: AnnouncedVersion[]) {
    let bytes = 0;
    const kept = versions.filter((one, idx) => {
      bytes += one.bytes;
      return idx < this.#limits.versions && bytes <= this.#limits.bytes;
    });
    this.#hold(kept);
    for (const version of versions) if (!kept.includes(version)) await this.#shelf.drop(version);
  }

  #hold(versions: AnnouncedVersion[]) {
    const holders = new Map<string, string[]>();
    for (const { version, names } of versions)
      for (const name of names) holders.set(name, [...(holders.get(name) ?? []), version]);
    this.#holders = holders;
  }

  //? A version announces its files just before its first page, so names read before a request do not say that nobody has
  //? its file.
  async #holdersOf(name: string): Promise<string[]> {
    const wantedAt = performance.now();
    while (!this.#holders.has(name) && this.#askedAt < wantedAt) {
      if (!this.#reading && !this.#mayRead()) break;
      this.#reading ??= this.#readAgain().finally(() => {
        this.#reading = null;
      });
      await this.#reading;
    }
    return this.#holders.get(name) ?? [];
  }

  #mayRead(): boolean {
    const { atOnce, everyMs } = SharedClientFiles.#reads;
    const now = performance.now();
    if (now < this.#restsUntil || this.#nextReadAt - now > (atOnce - 1) * everyMs) return false;
    this.#nextReadAt = Math.max(now, this.#nextReadAt) + everyMs;
    return true;
  }

  async #readAgain() {
    await Bun.sleep(SharedClientFiles.#reads.gatherMs);
    const begun = performance.now();
    let isQuick = false;
    try {
      await this.#readVersions();
      isQuick = performance.now() - begun < SharedClientFiles.#slowMs;
    } finally {
      if (!isQuick) this.#restsUntil = performance.now() + SharedClientFiles.#restMs;
    }
  }

  async #readVersions() {
    const askedAt = performance.now();
    const versions = await this.#shelf.versions();
    this.#hold(versions);
    this.#askedAt = askedAt;
    return versions;
  }

  static #megabytes(bytes: number) {
    return Math.ceil(bytes / (1024 * 1024));
  }

  #tellOnce(key: string, message: string) {
    if (this.#told.has(key)) return;
    this.#told.add(key);
    this.#logger.warn(message);
  }
}
