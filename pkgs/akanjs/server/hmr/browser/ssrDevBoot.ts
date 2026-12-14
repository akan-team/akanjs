import { SSR_DEV_CHUNK, SSR_DEV_ID_PREFIX, SSR_DEV_ROUTE_PREFIX } from "../csrDevManifest";
import type { CsrDevRuntimeApi } from "./csrDevRuntimeTypes";
import { SsrDevShimError } from "./ssrDevShimError";
import type { SsrDevBuild, SsrDevShimConfig, SsrDevShimHost } from "./ssrDevShimTypes";

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const loadScript = (src: string) =>
  new Promise<void>((resolve, reject) => {
    const element = document.createElement("script");
    element.src = src;
    element.async = false;
    element.onload = () => resolve();
    element.onerror = () =>
      reject(new SsrDevShimError("ssrDevScriptLoadFailed", `[akan-ssr-dev] ${src} failed to load`));
    document.head.appendChild(element);
  });

export class SsrDevBoot {
  readonly #host: SsrDevShimHost;
  readonly #config: SsrDevShimConfig;
  readonly #runtimeUrl: string;
  readonly #baseLoad: SsrDevShimHost["__webpack_chunk_load__"];
  readonly #baseRequire: SsrDevShimHost["__webpack_require__"];
  #booting: Promise<void> | null = null;
  #built: SsrDevBuild | null = null;

  constructor(host: SsrDevShimHost, config: SsrDevShimConfig, runtimeUrl: string) {
    this.#host = host;
    this.#config = config;
    this.#runtimeUrl = runtimeUrl;
    this.#baseLoad = host.__webpack_chunk_load__;
    this.#baseRequire = host.__webpack_require__;
  }

  install(): void {
    this.#host.__webpack_chunk_load__ = (id) => (id === SSR_DEV_CHUNK ? this.#boot() : this.#baseLoad(id));
    const require = (id: unknown) => this.#require(id);
    require.u = this.#baseRequire.u;
    this.#host.__webpack_require__ = require;
  }

  #require(id: unknown): unknown {
    if (typeof id !== "string" || !id.startsWith(SSR_DEV_ID_PREFIX)) return this.#baseRequire(id);
    const moduleId = id.slice(SSR_DEV_ID_PREFIX.length);
    const registry = this.#host.__akan as CsrDevRuntimeApi | undefined;
    if (!registry)
      throw new SsrDevShimError(
        "ssrDevRegistryMissing",
        `[akan-ssr-dev] ${id} was required before the registry loaded`,
      );
    if (registry.has(moduleId)) return registry.require(moduleId);
    return registry.whenDefined(moduleId).then(() => registry.require(moduleId));
  }

  // Asked until a registry exists: a boot build the user's code broke leaves none until the save that fixes it, and
  // giving up would fail this document for good (RSDW keeps a rejected chunk and never loads it again). In short holds
  // with a gap, so waiting tabs do not keep every socket the browser opens to this host.
  async #state(): Promise<SsrDevBuild> {
    try {
      const res = await fetch(`${SSR_DEV_ROUTE_PREFIX}boot.json?wait=10000`, { cache: "no-store" });
      if (res.ok) return (await res.json()) as SsrDevBuild;
    } catch {}
    await wait(1000);
    return await this.#state();
  }

  // app.js starts the bootstrap, which requires the import map's vendors. A whole build between the render (or
  // boot.json) and these loads pruned the files it named: ask again what to load.
  async #load(build: SsrDevBuild, vendors: Promise<unknown>, attempt: number): Promise<void> {
    this.#built = build;
    if (typeof build.epoch === "number") this.#host.__AKAN_SSR_EPOCH__ = build.epoch;
    try {
      await Promise.all([vendors, loadScript(SSR_DEV_ROUTE_PREFIX + String(build.vendorFile))]);
      await loadScript(`${SSR_DEV_ROUTE_PREFIX}app.js?g=${build.generation}`);
    } catch (error) {
      if (attempt >= 3) throw error;
      await wait(500);
      await this.#load(await this.#state(), vendors, attempt + 1);
    }
  }

  // Only once the manifest names that vendor file too: a write cut short between app.js and the manifest would otherwise
  // reload every new document until the next build. Never settled when it reloads, so nothing requires from this one.
  async #reloadOnto(vendorFile: string, attempt: number): Promise<void> {
    const current = await this.#state();
    if (current.vendorFile === vendorFile) {
      this.#host.location.reload();
      return await new Promise<void>(() => undefined);
    }
    if (attempt >= 4) return;
    await wait(500);
    await this.#reloadOnto(vendorFile, attempt + 1);
  }

  // A patch broadcast before this tab's WebSocket connected reached only hello's generation.
  #catchUp(): void {
    const hello = this.#host.__AKAN_SSR_HELLO_GENERATION__;
    if (typeof hello === "number") this.#host.__akan?.catchUp?.(hello, SSR_DEV_ROUTE_PREFIX);
  }

  // A backend restarting between the render and this load answers nothing for a moment; the registry answering again
  // is when to try once more.
  async #loadRuntime(attempt: number): Promise<void> {
    try {
      await loadScript(this.#runtimeUrl);
    } catch (error) {
      if (attempt >= 3) throw error;
      await wait(500);
      await this.#state();
      await this.#loadRuntime(attempt + 1);
    }
  }

  async #provideVendors(): Promise<void> {
    await Promise.all(
      this.#config.vendors.map(async (specifier) => {
        this.#host.__akan?.provide?.(`vendor:${specifier}`, await import(specifier));
      }),
    );
  }

  async #start(): Promise<void> {
    await this.#loadRuntime(0);
    const early = this.#host.__AKAN_SSR_EARLY_UPDATES__ ?? [];
    this.#host.__AKAN_SSR_EARLY_UPDATES__ = null;
    for (const update of early) this.#host.__akan?.hot?.(update);
    const build = this.#config.vendorFile ? this.#config : await this.#state();
    await this.#load(build, this.#provideVendors(), 0);
    // app.js names the build it came from, which a whole build between the render and this load may have replaced.
    const started = this.#host.__akan?.inspect?.();
    if (typeof started?.epoch === "number") this.#host.__AKAN_SSR_EPOCH__ = started.epoch;
    const vendorFile = started?.vendorFile;
    if (!vendorFile || vendorFile === this.#built?.vendorFile) return this.#catchUp();
    if (started.failed) return await this.#reloadOnto(vendorFile, 0);
    // Its vendor file too: one written after the render's names vendors the file this page loaded lacks. A start
    // that succeeded (the new package is a leaf's import) takes that file as well, which adds only the factories
    // this one lacked, since both are named by their content.
    try {
      await loadScript(SSR_DEV_ROUTE_PREFIX + vendorFile);
    } catch {
      return await this.#reloadOnto(vendorFile, 0);
    }
    this.#catchUp();
  }

  #boot(): Promise<void> {
    if (this.#booting) return this.#booting;
    this.#booting = this.#start().catch((error: unknown) => {
      // What clientScript compares a newer registry against: this document reloads onto one, and only onto one.
      const failed = this.#built ?? this.#config;
      this.#host.__AKAN_SSR_BOOT_FAILED__ = { generation: failed.generation || 0, epoch: failed.epoch ?? undefined };
      throw error;
    });
    this.#host.__AKAN_SSR_BOOT__ = this.#booting;
    return this.#booting;
  }
}
