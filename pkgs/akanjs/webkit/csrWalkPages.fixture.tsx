import { type ReactNode, useEffect, useState } from "react";
import type { CsrFrame, Screen } from "./csrFrame.fixture";
import { pathOf, type WalkPage } from "./csrWalkPlan.fixture";

interface RunEnd {
  at: number;
  page: string;
  isSending: boolean;
}

const waitOf = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The pages of a walk: each answers at once, late, or leads its visitor on, as the plan says. */
export class WalkPages {
  readonly #client: CsrFrame["client"];
  #ends: RunEnd[] = [];
  #moved: { at: number; paths: string[] } | null = null;
  /** How many times a page was mounted. */
  mounts = 0;
  /**
   * Two pages whose guards or renders ended in one turn of the clock are not told apart, so a redirect of the one may
   * have been taken for the other's: such a walk proves nothing.
   */
  isUndecided = false;
  #ask: ((run: () => void) => void) | null = null;
  #asked: (() => void) | null = null;

  constructor(client: CsrFrame["client"]) {
    this.#client = client;
  }

  begin() {
    this.#ends = [];
    this.#moved = null;
    this.isUndecided = false;
    this.#ask = null;
  }

  /** Has an effect of the page in front run something, as what the visitor pressed is drawn. */
  runInEffect(run: () => void) {
    this.#asked = run;
    this.#ask?.(() => {
      this.#asked?.();
      this.#asked = null;
    });
  }

  dropEffect() {
    this.#asked = null;
  }

  async #waitAs(page: string, ms: number, isSending = false) {
    await waitOf(ms);
    this.#note(page, isSending);
    this.isUndecided ||= Date.now() === this.#moved?.at && !this.#moved.paths.includes(`/${page}`);
  }

  /** A timer of the page at `address` leads `to` another: the run of a third that ends in that turn is taken for it. */
  noteMove(address: string, to = address) {
    this.#moved = { at: Date.now(), paths: [address, to].map(pathOf) };
  }

  #note(page: string, isSending: boolean) {
    const at = Date.now();
    this.#ends = this.#ends.filter((end) => at - end.at <= 1);
    this.isUndecided ||= this.#ends.some((end) => end.page !== page && (end.isSending || isSending));
    this.#ends.push({ at, page, isSending });
  }

  #sendOn({ sends }: WalkPage) {
    if (sends) void this.#client.router[sends.how](sends.to);
  }

  /** What a guard, a layout's guard or a render of the page does, `undefined` for one that does nothing. */
  #runOf(page: WalkPage, by: "guard" | "layoutGuard" | "render", ms?: number) {
    const { name, sends } = page;
    if (sends?.by !== by) return ms === undefined ? undefined : () => this.#waitAs(name, ms);
    if (!sends.ms) return () => this.#sendOn(page);
    return () => this.#waitAs(name, sends.ms, true).then(() => this.#sendOn(page));
  }

  #bodyOf(page: WalkPage) {
    const { name, sends, cleansMs, goesBackMs } = page;
    const { router, useCsr, usePathCtx, usePageActivityState } = this.#client;
    return ({ q }: { q?: string | null }) => {
      const { location } = usePathCtx();
      const { activity } = usePageActivityState();
      const { history } = useCsr();
      const [mountId] = useState(() => ++this.mounts);
      const isFront = activity === "current";
      const [asked, ask] = useState<{ run: () => void } | null>(null);
      useEffect(() => {
        if (isFront) this.#ask = (run) => ask({ run });
      }, [isFront]);
      useEffect(() => asked?.run(), [asked]);
      const cleans = () => {
        const { locations, idx } = history.current;
        if (locations[idx].entryId === location.entryId)
          void router.replace(`/${name}`, { shallow: true, scrollToTop: false });
      };
      useEffect(() => {
        const ms = sends?.by === "effect" ? sends.ms : (goesBackMs ?? (location.search ? cleansMs : undefined));
        if (!isFront || ms === undefined) return;
        const leave = () => {
          this.#note(page.name, true);
          if (goesBackMs !== undefined) return void router.back();
          return sends ? this.#sendOn(page) : cleans();
        };
        if (!ms) return leave();
        const timer = setTimeout(leave, ms);
        return () => clearTimeout(timer);
      }, [isFront, location.search]);
      return (
        <main data-entry={location.entryId} data-page={name} data-mount={mountId}>
          {`/${name}${q ? `?q=${q}` : ""}`}
        </main>
      );
    };
  }

  screenOf(page: WalkPage): Screen {
    const { name, transition, cache, previousPageStays, stackOn, layoutMs, sends } = page;
    const Body = this.#bodyOf(page);
    const read = this.#runOf(page, "render", page.drawMs);
    const draw = ({ q }: { q?: string | null }): ReactNode | Promise<ReactNode> => {
      const drawn = sends?.by === "render" ? null : <Body q={q} />;
      return read ? Promise.resolve(read()).then(() => drawn) : drawn;
    };
    return {
      segment: name,
      search: "q",
      guard: this.#runOf(page, "guard", page.guardMs),
      layoutGuard: this.#runOf(page, "layoutGuard"),
      layout: layoutMs === undefined ? undefined : () => this.#waitAs(name, layoutMs),
      draw,
      loading: () => <i data-loading="">…</i>,
      isKept: page.isKept,
      config: { transition, cache: !!cache, previousPageStays, stackOn },
    };
  }
}
