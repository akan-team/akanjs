interface BuildErrorState {
  phase: string;
  generation: number;
  message: string;
  files: number;
}

export interface BuildStatusDetail {
  phase?: string;
  generation?: number;
  message?: string;
  files?: number;
}

const OVERLAY_CSS =
  "@keyframes akan-hmr-spin{to{transform:rotate(360deg)}}" +
  ".__akan_hmr_overlay{position:fixed;left:16px;bottom:16px;z-index:2147483647;display:flex;align-items:flex-start;gap:9px;max-width:min(420px,calc(100vw - 32px));padding:10px 12px;border-radius:16px;background:rgba(17,24,39,.94);color:#fff;font:500 13px/1.25 ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;box-shadow:0 10px 28px rgba(0,0,0,.28);pointer-events:none;opacity:0;transform:translateY(6px);transition:opacity .15s ease,transform .15s ease;backdrop-filter:blur(8px)}" +
  ".__akan_hmr_overlay[data-show=true]{opacity:1;transform:translateY(0)}" +
  ".__akan_hmr_overlay[data-status=error]{background:rgba(127,29,29,.96);border:1px solid rgba(252,165,165,.55)}" +
  ".__akan_hmr_overlay[data-status=ok]{background:rgba(6,95,70,.94);border:1px solid rgba(110,231,183,.45)}" +
  ".__akan_hmr_spinner{width:14px;height:14px;margin-top:1px;border:2px solid rgba(255,255,255,.32);border-top-color:#fff;border-radius:999px;animation:akan-hmr-spin .75s linear infinite;flex:none}" +
  ".__akan_hmr_overlay[data-status=error] .__akan_hmr_spinner,.__akan_hmr_overlay[data-status=ok] .__akan_hmr_spinner{animation:none;border-color:rgba(255,255,255,.72);border-top-color:rgba(255,255,255,.72)}" +
  ".__akan_hmr_body{display:flex;flex-direction:column;gap:3px;min-width:0}" +
  ".__akan_hmr_detail{font:400 12px/1.35 ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;color:rgba(255,255,255,.82);white-space:pre-wrap;overflow-wrap:anywhere}" +
  "@media (prefers-reduced-motion:reduce){.__akan_hmr_overlay{transition:none}.__akan_hmr_spinner{animation:none}}";

const OVERLAY_HTML =
  '<span class="__akan_hmr_spinner" aria-hidden="true"></span><span class="__akan_hmr_body"><span data-akan-hmr-label>Updating...</span><span class="__akan_hmr_detail" data-akan-hmr-detail></span></span>';

const formatBuildStatusDetail = (msg: BuildStatusDetail, failedPhaseCount = 0) => {
  const parts: string[] = [];
  if (typeof msg.generation === "number" && msg.generation > 0) parts.push(`generation ${msg.generation}`);
  if (typeof msg.files === "number") parts.push(`${msg.files} file${msg.files === 1 ? "" : "s"}`);
  if (failedPhaseCount > 1) parts.push(`${failedPhaseCount} failed phases`);
  const prefix = parts.length > 0 ? parts.join(" · ") : "";
  if (!msg.message) return prefix;
  return prefix ? `${prefix}\n${msg.message}` : msg.message;
};

export class HmrOverlay {
  readonly #systemPage: boolean;
  #el: HTMLElement | null = null;
  #labelEl: Element | null = null;
  #detailEl: Element | null = null;
  #styleEl: HTMLStyleElement | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #hideTimer: ReturnType<typeof setTimeout> | null = null;
  #nextToken = 1;
  readonly #jobs = new Map<number, string>();
  readonly #buildErrors = new Map<string, BuildErrorState>();

  constructor(systemPage: boolean) {
    this.#systemPage = systemPage;
  }

  begin(label: string, immediate = false) {
    const token = this.#nextToken++;
    this.#jobs.set(token, label || "Updating...");
    if (!this.#hasBuildErrors()) this.#setLabel(this.#latestLabel());
    this.#clearHideTimer();
    if (immediate) {
      if (this.#timer) clearTimeout(this.#timer);
      this.#showNow();
    } else if (!this.#timer && this.#el?.getAttribute("data-show") !== "true") {
      this.#timer = setTimeout(() => this.#showNow(), 120);
    }
    return token;
  }

  relabel(token: number, label: string) {
    if (!this.#jobs.has(token)) return;
    this.#jobs.set(token, label || "Updating...");
    if (!this.#hasBuildErrors()) this.#setLabel(this.#latestLabel());
  }

  end(token: number) {
    this.#jobs.delete(token);
    this.#settle();
  }

  #settle() {
    if (this.#hasBuildErrors()) {
      this.#renderBuildErrors();
      return;
    }
    if (this.#jobs.size > 0) {
      this.#setLabel(this.#latestLabel());
      return;
    }
    if (this.#timer) {
      clearTimeout(this.#timer);
      this.#timer = null;
    }
    if (!this.#el) return;
    this.#el.setAttribute("data-show", "false");
    if (this.#hideTimer) clearTimeout(this.#hideTimer);
    this.#hideTimer = setTimeout(() => this.#removeWhenIdle(false), 180);
  }

  showBuildError(msg: BuildStatusDetail) {
    const phase = msg.phase || "build";
    const generation = typeof msg.generation === "number" ? msg.generation : 0;
    const previous = this.#buildErrors.get(phase);
    if (previous && generation < previous.generation) return;
    const state = {
      phase,
      generation,
      message: msg.message || "Build failed",
      files: typeof msg.files === "number" ? msg.files : 0,
    };
    this.#buildErrors.set(phase, state);
    console.error("[akan-hmr] build failed", state);
    this.#renderBuildErrors();
  }

  clearBuildError(msg: BuildStatusDetail) {
    const phase = msg.phase || "build";
    const current = this.#buildErrors.get(phase);
    if (!current) return;
    const generation = typeof msg.generation === "number" ? msg.generation : 0;
    const sameGeneration = phase === "backend" || phase === "route";
    const recovered = sameGeneration ? generation >= current.generation : generation > current.generation;
    if (!recovered) return;
    this.#buildErrors.delete(phase);
    this.#showRecovered(msg);
  }

  //? A backend that restarted since these went out, and sends each phase failing now right after its hello, never
  //? recovers the others: its route builds and statuses start over, so the fix of one is nothing it would report.
  dropBuildErrorsExcept(failing: string[]) {
    let dropped = false;
    for (const phase of [...this.#buildErrors.keys()]) {
      if (failing.includes(phase)) continue;
      this.#buildErrors.delete(phase);
      dropped = true;
    }
    if (dropped && !this.#systemPage) this.#showRecovered({});
    return dropped;
  }

  // A render error belongs to no build phase and no status reports its fix; this page rendering again is the only sign.
  clearRenderError() {
    if (!this.#buildErrors.delete("build")) return;
    this.#showRecovered({});
  }

  /** The page it was about left the screen. */
  forgetRenderError() {
    if (this.#buildErrors.delete("build")) this.#settle();
  }

  #hasBuildErrors() {
    return this.#buildErrors.size > 0;
  }

  #latestLabel() {
    return [...this.#jobs.values()].at(-1) || "Updating...";
  }

  #setLabel(label: string) {
    if (this.#labelEl) this.#labelEl.textContent = label;
  }

  #setDetail(detail: string) {
    if (this.#detailEl) this.#detailEl.textContent = detail;
  }

  #clearHideTimer() {
    if (!this.#hideTimer) return;
    clearTimeout(this.#hideTimer);
    this.#hideTimer = null;
  }

  #ensure(): HTMLElement {
    if (this.#el && this.#labelEl) return this.#el;
    if (!this.#styleEl) {
      this.#styleEl = document.createElement("style");
      this.#styleEl.textContent = OVERLAY_CSS;
      document.head.appendChild(this.#styleEl);
    }
    const el = document.createElement("div");
    el.className = "__akan_hmr_overlay";
    el.setAttribute("data-status", "updating");
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    el.innerHTML = OVERLAY_HTML;
    this.#el = el;
    this.#labelEl = el.querySelector("[data-akan-hmr-label]");
    this.#detailEl = el.querySelector("[data-akan-hmr-detail]");
    (document.body || document.documentElement).appendChild(el);
    return el;
  }

  #reveal(el: HTMLElement) {
    requestAnimationFrame(() => el.setAttribute("data-show", "true"));
  }

  #showNow() {
    this.#timer = null;
    if (this.#jobs.size === 0) return;
    if (this.#hasBuildErrors()) {
      this.#renderBuildErrors();
      return;
    }
    const el = this.#ensure();
    el.setAttribute("data-status", "updating");
    this.#clearHideTimer();
    this.#setLabel(this.#latestLabel());
    this.#setDetail("");
    this.#reveal(el);
  }

  #renderBuildErrors() {
    if (!this.#hasBuildErrors()) return;
    if (this.#timer) {
      clearTimeout(this.#timer);
      this.#timer = null;
    }
    this.#clearHideTimer();
    const el = this.#ensure();
    const phases = [...this.#buildErrors.keys()].sort();
    el.setAttribute("data-status", "error");
    this.#setLabel(`Build failed: ${phases.join(", ")}`);
    this.#setDetail(formatBuildStatusDetail(this.#latestBuildError(phases), phases.length));
    this.#reveal(el);
  }

  #latestBuildError(phases: string[]): BuildErrorState {
    let latest = this.#buildErrors.get(phases[0] ?? "");
    for (const phase of phases.slice(1)) {
      const next = this.#buildErrors.get(phase);
      if (next && (!latest || next.generation >= latest.generation)) latest = next;
    }
    return latest ?? { phase: "build", generation: 0, message: "", files: 0 };
  }

  #showRecovered(msg: BuildStatusDetail) {
    if (this.#hasBuildErrors()) {
      this.#renderBuildErrors();
      return;
    }
    if (this.#hideTimer) clearTimeout(this.#hideTimer);
    const el = this.#ensure();
    el.setAttribute("data-status", "ok");
    this.#setLabel("Build recovered");
    this.#setDetail(formatBuildStatusDetail(msg));
    this.#reveal(el);
    this.#hideTimer = setTimeout(() => {
      if (this.#jobs.size > 0) {
        this.#showNow();
        return;
      }
      if (!this.#el) return;
      this.#el.setAttribute("data-show", "false");
      this.#hideTimer = setTimeout(() => this.#removeWhenIdle(true), 180);
    }, 900);
  }

  #removeWhenIdle(unlessBuildErrors: boolean) {
    const el = this.#el;
    if (!el || this.#jobs.size > 0 || (unlessBuildErrors && this.#hasBuildErrors()) || !el.parentNode) return;
    el.parentNode.removeChild(el);
    this.#el = null;
    this.#labelEl = null;
    this.#detailEl = null;
  }
}
