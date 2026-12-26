import { type HmrClientKind, type HmrCssAsset, type HmrMessage, hmrSocketPath } from "../../hmrProtocol";
import { HmrClientReports } from "./hmrClientReports";
import { hmrHost, type HmrMessageOf, type HmrTraceRecord, reloadOnceServed, reloadSoon } from "./hmrHost";
import { HmrOverlay } from "./hmrOverlay";
import { HmrReactRefresh } from "./hmrReactRefresh";
import {
  catchUpSsrRegistry,
  csrGenerationMoved,
  holdsSsrRegistry,
  ssrBootFailedBefore,
  ssrRegistryGone,
  ssrRegistryReplaced,
  ssrRegistryStartFailed,
} from "./hmrRegistryState";

interface TracedMessage {
  generation?: number;
  trace?: unknown;
}

//* A classic inline script that runs before any module script. swapCss must drop both the SSR <link> and the CSR
//* artifact's inline <style data-akan-css="active">, or every CSS save leaves two sheets.
export class HmrClient {
  //? A render error names no phase: the build of any part of the page going green again may be its fix.
  static readonly #pagePhases = new Set<string>(["pages", "ssr", "route"]);
  readonly #syncNavigation: boolean;
  readonly #syncNavigationClientId = Math.random().toString(36).slice(2) + Date.now().toString(36);
  readonly #client: HmrClientKind;
  // The dev error page a failed render served: it runs no app, so any sign of a fixed build reloads it.
  readonly #systemPage: boolean;
  readonly #url: string;
  readonly #overlay: HmrOverlay;
  readonly #reports: HmrClientReports;
  readonly #refresh = new HmrReactRefresh();
  readonly #traces: HmrTraceRecord[];
  #attempts = 0;
  #socket: WebSocket | null = null;
  #lastBuildId: number | null = null;
  #lastDictionaryStamp: string | null = null;
  #lastStartedAt: number | null = null;
  #renderErrors = 0;
  #rscRefreshSeq = 0;
  #rscRefreshedSeq = 0;

  constructor(syncNavigation: boolean) {
    const host = hmrHost();
    this.#syncNavigation = syncNavigation;
    this.#client = host.__AKAN_HMR_CLIENT__ === "csr" ? "csr" : "ssr";
    this.#systemPage = !!host.__AKAN_HMR_SYSTEM_PAGE__;
    this.#url = `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}${hmrSocketPath(this.#client)}`;
    this.#overlay = new HmrOverlay(this.#systemPage);
    this.#reports = new HmrClientReports(this.#client);
    host.__AKAN_HMR_TRACES__ = host.__AKAN_HMR_TRACES__ || [];
    this.#traces = host.__AKAN_HMR_TRACES__;
  }

  static install(syncNavigation: boolean) {
    const host = hmrHost();
    if (host.__AKAN_HMR_INSTALLED__) return;
    host.__AKAN_HMR_INSTALLED__ = true;
    new HmrClient(syncNavigation).#start();
  }

  #start() {
    hmrHost().__AKAN_DEV_SYNC_NAVIGATION__ = (href, kind) => {
      if (new URL(href, location.origin).pathname !== location.pathname) this.#overlay.forgetRenderError();
      this.#sendSyncNavigation(href, kind);
    };
    hmrHost().__AKAN_DEV_RELOAD__ = () => void reloadOnceServed();
    hmrHost().__AKAN_DEV_RENDER_ERROR__ = (error) => {
      if (error === null) this.#overlay.clearRenderError();
      else this.#showRenderError(error instanceof Error ? error.message : String(error));
    };
    if (!this.#systemPage) this.#reports.listen();
    this.#refresh.installStubs();
    //? A CSR page has no import map to load the refresh runtime from; the registry dev bundle installs its own.
    if (this.#client === "ssr" && !this.#systemPage) this.#refresh.preload();
    this.#connect();
  }

  #sendSyncNavigation(href: string, kind: HmrMessageOf<"sync-navigation">["kind"]) {
    const socket = this.#socket;
    if (hmrHost().__AKAN_DEV_SYNC_NAVIGATION_APPLYING__ || !this.#syncNavigation) return;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    try {
      const target = new URL(href, location.origin);
      const message: HmrMessage = {
        type: "sync-navigation",
        clientId: this.#syncNavigationClientId,
        href: target.pathname + target.search + target.hash,
        kind: kind || "push",
      };
      socket.send(JSON.stringify(message));
    } catch (e) {
      console.warn("[akan-hmr] sync navigation send failed", e);
    }
  }

  #connect() {
    let socket: WebSocket;
    try {
      socket = new WebSocket(this.#url);
    } catch (e) {
      console.error("[akan-hmr] ws init failed", e);
      this.#schedule();
      return;
    }
    this.#socket = socket;
    socket.addEventListener("message", (ev: MessageEvent) => {
      let msg: HmrMessage | null;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== "string") return;
      this.#dispatch(msg);
    });
    socket.addEventListener("close", () => {
      this.#socket = null;
      this.#reports.lost();
      this.#schedule();
    });
    socket.addEventListener("error", () => {
      try {
        this.#socket?.close();
      } catch {}
    });
  }

  #schedule() {
    this.#attempts = Math.min(this.#attempts + 1, 6);
    const delay = Math.min(30000, 250 * 2 ** (this.#attempts - 1));
    setTimeout(() => this.#connect(), delay);
  }

  #dispatch(msg: HmrMessage) {
    if (msg.type === "hello") this.#onHello(msg);
    else if (msg.type === "reload") this.#onReload();
    else if (msg.type === "rsc-refresh") this.#refreshRsc(msg);
    else if (msg.type === "csr-update") this.#applyCsrUpdate(msg);
    else if (msg.type === "ssr-update") this.#applySsrUpdate(msg);
    else if (msg.type === "css-update") this.#onCssUpdate(msg);
    else if (msg.type === "sync-navigation") this.#onSyncNavigation(msg);
    else if (msg.type === "build-status") this.#onBuildStatus(msg);
    else if (msg.type === "ok")
      this.#overlay.clearBuildError({
        phase: "build",
        generation: typeof msg.generation === "number" ? msg.generation : Number.MAX_SAFE_INTEGER,
        files: 0,
      });
    else if (msg.type === "error") this.#onRenderError(msg);
  }

  //? Told to every tab: the failure of another page says nothing about the one this tab shows.
  #onRenderError(msg: HmrMessageOf<"error">) {
    if (msg.path !== undefined && msg.path !== location.pathname) return;
    this.#renderErrors += 1;
    this.#showRenderError(msg.message);
  }

  #showRenderError(message: string) {
    console.error("[akan-hmr]", message);
    this.#overlay.showBuildError({ phase: "build", generation: 0, message, files: 0 });
  }

  #onHello(msg: HmrMessageOf<"hello">) {
    this.#attempts = 0;
    if (this.#socket) this.#reports.heard(this.#socket);
    const runtime = hmrHost().__AKAN_HMR_RUNTIME__;
    if (runtime && typeof msg.hmrRuntime === "string" && msg.hmrRuntime !== runtime) {
      this.#reloadForUpdate("the dev server runs another HMR runtime than this page");
      return;
    }
    const dropped = Array.isArray(msg.failingPhases) && this.#overlay.dropBuildErrorsExcept(msg.failingPhases);
    if (dropped && this.#systemPage) {
      this.#reloadForUpdate("the build that failed to render this page recovered");
      return;
    }
    const isRestarted = this.#isAnotherServer(msg.startedAt);
    if (this.#client === "csr") {
      if (csrGenerationMoved(msg.csrGeneration)) this.#reloadForUpdate("missed a CSR update while disconnected");
      else if (isRestarted) hmrHost().__AKAN_CSR_REFRESH__?.();
      return;
    }
    if (this.#systemPage) {
      if (isRestarted || (this.#lastBuildId !== null && msg.buildId !== this.#lastBuildId)) location.reload();
      this.#lastBuildId = msg.buildId;
      return;
    }
    const stale = this.#staleSsrRegistryReason(msg);
    if (stale) {
      this.#reloadForUpdate(stale);
      return;
    }
    this.#onSsrHello(msg, isRestarted);
  }

  #isAnotherServer(startedAt: number | undefined) {
    if (typeof startedAt !== "number") return false;
    const isAnother = this.#lastStartedAt !== null && this.#lastStartedAt !== startedAt;
    this.#lastStartedAt = startedAt;
    return isAnother;
  }

  #staleSsrRegistryReason(msg: HmrMessageOf<"hello">) {
    if (ssrRegistryReplaced(msg.ssrEpoch))
      return "the dev server rebuilt the SSR registry while this tab held the previous one";
    if (ssrRegistryGone(msg.ssrEpoch))
      return "the dev server has no SSR registry yet: a new session or a config restart is building one";
    if (ssrBootFailedBefore(msg.ssrGeneration, msg.ssrEpoch))
      return "the SSR registry this tab failed to load was rebuilt";
    return null;
  }

  #onSsrHello(msg: HmrMessageOf<"hello">, isRestarted: boolean) {
    if (isRestarted && this.#refresh.isPageGone) {
      this.#reloadBlankPage();
      return;
    }
    if (typeof msg.ssrGeneration === "number") hmrHost().__AKAN_SSR_HELLO_GENERATION__ = msg.ssrGeneration;
    const sameRegistry = holdsSsrRegistry(msg.ssrEpoch);
    if (sameRegistry) catchUpSsrRegistry(msg.ssrGeneration);
    // A dictionary save restarts the backend at build id 0 again, so only its files' stamp says the texts moved.
    const dictionaryMoved =
      this.#lastDictionaryStamp !== null &&
      typeof msg.dictionaryStamp === "string" &&
      msg.dictionaryStamp !== this.#lastDictionaryStamp;
    if (typeof msg.dictionaryStamp === "string") this.#lastDictionaryStamp = msg.dictionaryStamp;
    if (this.#lastBuildId === null || (msg.buildId === this.#lastBuildId && !dictionaryMoved)) {
      this.#lastBuildId = msg.buildId;
      if (isRestarted) void this.#askServerAgain();
      return;
    }
    // A restarted backend dropped whatever was sent meanwhile: the patches just caught up, then the refresh. Only
    // onto the registry this tab holds: a new dev session or a config restart builds another from generation 1.
    if (sameRegistry) this.#refreshRsc({ buildId: msg.buildId });
    else location.reload();
  }

  //? A save of server code alone changes nothing the build made, only what the server answers. Without a build id, as the
  //? app's own `router.refresh()` asks: an answer that fails leaves the page, and what was typed into it, as it is.
  async #askServerAgain() {
    const overlayToken = this.#overlay.begin("Refreshing page...");
    const errorsBefore = this.#renderErrors;
    try {
      await hmrHost().__akan?.whenSettled?.();
      await hmrHost().__AKAN_RSC_REFRESH__?.();
      if (this.#renderErrors === errorsBefore) this.#overlay.clearRenderError();
    } catch (error) {
      console.warn("[akan-hmr] the page keeps the answers it had before the server restarted", error);
    } finally {
      this.#overlay.end(overlayToken);
    }
  }

  #reloadBlankPage() {
    this.#reloadForUpdate("an error took the page away, and this save may fix it");
  }

  #onReload() {
    this.#overlay.begin("Reloading...", true);
    try {
      hmrHost().__AKAN_RSC_CLEAR_CACHE__?.();
    } catch {}
    reloadSoon();
  }

  #onCssUpdate(msg: HmrMessageOf<"css-update">) {
    const cssUrl = HmrClient.#selectCssUrl(msg.cssAssets);
    if (cssUrl) {
      this.#swapCss(cssUrl);
      return;
    }
    this.#overlay.begin("Reloading...", true);
    location.reload();
  }

  #onSyncNavigation(msg: HmrMessageOf<"sync-navigation">) {
    if (!this.#syncNavigation || msg.clientId === this.#syncNavigationClientId || !msg.href) return;
    window.dispatchEvent(
      new CustomEvent("akan:sync-navigation", { detail: { href: msg.href, kind: msg.kind || "push" } }),
    );
  }

  #onBuildStatus(msg: HmrMessageOf<"build-status">) {
    if (msg.status === "error") {
      this.#overlay.showBuildError(msg);
      return;
    }
    if (msg.status === "ok" && this.#systemPage) {
      this.#reloadForUpdate("the build that failed to render this page recovered");
      return;
    }
    if (msg.status !== "ok") return;
    this.#overlay.clearBuildError(msg);
    if (HmrClient.#pagePhases.has(msg.phase)) this.#overlay.clearRenderError();
  }

  #reloadForUpdate(reason: string) {
    console.warn(`[akan-hmr] reloading the page: ${reason}`);
    this.#overlay.begin("Reloading...", true);
    reloadSoon();
  }

  // Kept in the page so a latency probe can line up the build side's marks with when the page took the update.
  #recordTrace(kind: string, msg: TracedMessage, receivedAt: number, appliedAt: number | null) {
    this.#traces.push({ kind, generation: msg.generation, trace: msg.trace || null, receivedAt, appliedAt });
    if (this.#traces.length > 64) this.#traces.shift();
  }

  // A registry page (self.__akan) patches itself; a single-file CSR artifact can only reload.
  #applyCsrUpdate(msg: HmrMessageOf<"csr-update">) {
    this.#recordTrace("csr", msg, Date.now(), null);
    const registry = hmrHost().__akan;
    if (msg.reload || !registry || typeof registry.hot !== "function") {
      this.#reloadForUpdate(msg.reason || "the CSR bundle was rebuilt");
      return;
    }
    registry.hot(msg);
  }

  // An SSR page in registry mode. One that has not loaded its registry yet keeps the update for the registry's start.
  #applySsrUpdate(msg: HmrMessageOf<"ssr-update">) {
    this.#recordTrace("ssr", msg, Date.now(), null);
    if (this.#systemPage) {
      this.#reloadForUpdate("a save changed the client code of the page that failed to render");
      return;
    }
    if (ssrBootFailedBefore(msg.generation)) {
      this.#reloadForUpdate("the SSR registry this tab failed to load was updated");
      return;
    }
    if (this.#refresh.isPageGone) {
      this.#reloadBlankPage();
      return;
    }
    const host = hmrHost();
    const registry = host.__akan;
    // Directly: a registry whose app.js never started would only queue it, and one that failed to start takes a reload
    // of its own generation too (its app.js may have booted beside the vendor file of the build before).
    const startFailed = ssrRegistryStartFailed();
    const held = registry?.generation;
    const ahead = !(typeof held === "number" && msg.generation <= held);
    const own = startFailed && typeof held === "number" && msg.generation >= held;
    if (msg.reload && registry && (ahead || own)) {
      this.#reloadForUpdate(msg.reason || "the SSR registry was rebuilt");
      return;
    }
    if (registry && typeof registry.hot === "function") {
      registry.hot(msg);
      return;
    }
    host.__AKAN_SSR_EARLY_UPDATES__ = host.__AKAN_SSR_EARLY_UPDATES__ || [];
    const early = host.__AKAN_SSR_EARLY_UPDATES__;
    early.push(msg);
    if (early.length > 64) early.shift();
  }

  // After the registry applied every patch it was handed: the payload names the client modules those patches brought.
  #refreshRsc(msg: Omit<HmrMessageOf<"rsc-refresh">, "type">) {
    if (this.#refresh.isPageGone) {
      this.#reloadBlankPage();
      return;
    }
    const receivedAt = Date.now();
    // A newer refresh supersedes this one: it waits for the patches that came with it, which this wait did not.
    const seq = ++this.#rscRefreshSeq;
    const refresh = () => {
      if (seq === this.#rscRefreshSeq) this.#doRefreshRsc(msg, receivedAt, seq);
    };
    const settle = () => {
      const registry = hmrHost().__akan;
      return registry && typeof registry.whenSettled === "function" ? registry.whenSettled() : null;
    };
    // A registry still booting holds the updates that came first; the payload may name what they bring. One whose boot
    // failed never starts, so it has nothing to wait for.
    const booting = hmrHost().__AKAN_SSR_BOOT__;
    const settled = booting ? Promise.resolve(booting).then(settle, () => null) : settle();
    if (!settled) {
      refresh();
      return;
    }
    settled.then(refresh, refresh);
  }

  #doRefreshRsc(msg: Omit<HmrMessageOf<"rsc-refresh">, "type">, receivedAt: number, seq: number) {
    const started = performance.now();
    const overlayToken = this.#overlay.begin("Refreshing page...");
    const host = hmrHost();
    try {
      host.__AKAN_RSC_CLEAR_CACHE__?.();
    } catch {}
    if (!host.__AKAN_RSC_REFRESH__) {
      console.warn("[akan-hmr] RSC refresh API unavailable, falling back to full reload");
      this.#overlay.relabel(overlayToken, "Reloading...");
      reloadSoon();
      return;
    }
    Promise.resolve(host.__AKAN_RSC_REFRESH__({ buildId: msg.buildId })).then(
      () => {
        // One started before a newer refresh can finish after it; the newer one's build is what the page shows.
        if (seq >= this.#rscRefreshedSeq) {
          this.#rscRefreshedSeq = seq;
          this.#lastBuildId = msg.buildId;
        }
        this.#recordTrace("rsc-refresh", msg, receivedAt, Date.now());
        this.#overlay.end(overlayToken);
        this.#overlay.clearRenderError();
        // eslint-disable-next-line eslint/no-console -- a refresh's timing is for the developer's console, at debug so it stays quiet by default
        console.debug?.("[akan-hmr] RSC refreshed", {
          buildId: msg.buildId,
          generation: msg.generation,
          routeIds: msg.routeIds,
          changedFiles: msg.changedFiles?.length,
          durationMs: Math.round(performance.now() - started),
        });
      },
      (err: unknown) => {
        console.error("[akan-hmr] RSC refresh failed, falling back to full reload", err);
        this.#overlay.relabel(overlayToken, "Update failed, reloading...");
        void reloadOnceServed();
      },
    );
  }

  #swapCss(href: string) {
    const overlayToken = this.#overlay.begin("Updating styles...");
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    link.setAttribute("data-akan-css", "pending");
    link.addEventListener("load", () => {
      document.querySelectorAll("link[data-akan-css=active], style[data-akan-css=active]").forEach((prev) => {
        prev.parentNode?.removeChild(prev);
      });
      link.setAttribute("data-akan-css", "active");
      this.#overlay.end(overlayToken);
    });
    link.addEventListener("error", () => {
      link.parentNode?.removeChild(link);
      this.#overlay.end(overlayToken);
    });
    document.head.appendChild(link);
  }

  static #selectCssUrl(cssAssets: Partial<Record<string, HmrCssAsset>> | undefined) {
    if (!cssAssets || typeof cssAssets !== "object") return null;
    const urls = new Map<string, string>();
    for (const [key, asset] of Object.entries(cssAssets)) {
      const url = asset?.cssUrl ? HmrClient.#sameOriginUrl(asset.cssUrl) : null;
      if (url) urls.set(key, url);
    }
    for (const part of location.pathname.split("/").filter(Boolean)) {
      const url = urls.get(part);
      if (url) return url;
    }
    return urls.get("") ?? null;
  }

  //? A stylesheet the page swaps in comes from its own dev server, never a URL a message could point elsewhere.
  static #sameOriginUrl(cssUrl: string) {
    try {
      const url = new URL(cssUrl, location.origin);
      return url.origin === location.origin ? url.pathname + url.search : null;
    } catch {
      return null;
    }
  }
}
