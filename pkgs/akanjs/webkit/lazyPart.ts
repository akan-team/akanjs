import * as React from "react";
import { lostChunkOf, servedAgain, statusOf } from "../client/goneChunk";
import { asksReload, awaitPart, type GonePartError } from "../client/pageNotices";
import type { LazyCode, LazyFailure } from "./lazyCode";
import { isTakenByApp } from "./partBoundary";
import { ServedPlaces } from "./servedPlaces";

type PartProps = Record<string, unknown>;
type PartModule = { default: React.ComponentType<PartProps> };

interface SpotProps {
  part: LazyPart;
  shown: PartProps;
  isHydrating: boolean;
}

//? React draws a failed part a second time before it hands the failure to a boundary, which must not fetch it again.
const shownMs = 1_000;
const neverChanges = () => () => undefined;
const useHydrating =
  process.env.AKAN_PUBLIC_RENDER_ENV === "csr"
    ? () => false
    : () =>
        React.useSyncExternalStore(
          neverChanges,
          () => false,
          () => true,
        );

const Waiting = ({ loaded }: { loaded: Promise<void> }) => {
  React.use(loaded);
  return null;
};

/** What draws one lazy piece. One whose files were lost keeps its place, and is drawn there once they are in. */
export class LazyPart {
  readonly code: LazyCode<PartModule>;
  missing: () => React.ReactNode;
  readonly Part: React.LazyExoticComponent<React.ComponentType<PartProps>>;
  /** None in a CSR bundle, which has no HTML of the server's to hydrate. */
  readonly served: ServedPlaces | null;
  goneWith?: GonePartError;
  #isPursued = false;
  #told: "lost" | "gone" | null = null;

  constructor(code: LazyCode<PartModule>, fallback: () => React.ReactNode) {
    this.code = code;
    this.missing = fallback;
    this.served = process.env.AKAN_PUBLIC_RENDER_ENV === "csr" ? null : new ServedPlaces(code);
    const place = { default: this.#Place };
    this.Part = React.lazy(() => {
      if (typeof window === "undefined") return code.read();
      const reading = code.read(place);
      awaitPart(this);
      return reading;
    });
  }

  get isAwaited(): boolean {
    return this.#told !== "gone" && this.code.isAwaited(this.served?.idleListeners ?? 0);
  }

  redraw = (): void => this.code.tell();

  readonly #Place = (shown: PartProps): React.ReactElement =>
    React.createElement(spot(), { part: this, shown, isHydrating: useHydrating() });

  /** Asks while the part stands somewhere, a 404 too: a deploy in turns has the file again as its next server answers. */
  async pursue(): Promise<void> {
    if (this.#isPursued) return;
    this.#isPursued = true;
    for (let turn = 0; !this.code.module; turn++) {
      const error = this.code.failure?.error;
      const url = lostChunkOf(error);
      if (!url) break;
      const isGone = (await statusOf(url)) === 404;
      if (!this.#told || (isGone && this.#told === "lost")) {
        this.#told = isGone ? "gone" : "lost";
        const said = Object.assign(error as Error, isGone && { isGone });
        if (isGone) {
          this.goneWith = said;
          globalThis.__AKAN_PART_NOTICES__?.gone?.(this, said);
        }
        LazyPart.tell(said);
      }
      if (!(await servedAgain(() => (this.code.isWanted(this.served?.idleListeners ?? 0) ? [url] : []), turn, isGone)))
        break;
      await this.code.preload();
    }
    if (this.code.module) this.goneWith = undefined;
    if (this.#told === "gone" && this.code.module) asksReload(null);
    this.#isPursued = false;
  }

  //? The page's own listener reports it, and loads a document for a script a deploy took.
  static tell(error: unknown): void {
    void Promise.reject(error);
  }
}

//? Made at its first use: React under the `react-server` condition, where `lazy()` runs too, has no `Component`.
const makeSpot = () =>
  class LazyPartSpot extends React.Component<SpotProps, { failure: LazyFailure | null }> {
    override state = { failure: LazyPartSpot.#newOf(this.props.part.code.failure) };
    #leave?: () => void;

    /** `null` for one that was shown: whoever draws the part anew asks for it anew. */
    static #newOf(failure: LazyFailure | null) {
      return failure && Date.now() - failure.at < shownMs ? failure : null;
    }

    override componentDidMount() {
      const { code } = this.props.part;
      this.#leave = code.subscribe(() => this.setState({ failure: code.failure }));
      if (code.module) this.forceUpdate();
      else if (this.state.failure) void this.props.part.pursue();
      else void code.preload();
    }

    override componentWillUnmount() {
      this.#leave?.();
    }

    override render() {
      const { part, shown, isHydrating } = this.props;
      const { module, failure: last } = part.code;
      if (module) return React.createElement(module.default, shown);
      const failure = this.state.failure ?? (isHydrating ? last : null);
      if (failure) {
        if (!lostChunkOf(failure.error) || isTakenByApp(this)) throw failure.error;
        void part.pursue();
        awaitPart(part);
      }
      if (process.env.AKAN_PUBLIC_RENDER_ENV !== "csr" && isHydrating && part.served)
        return React.createElement(Waiting, { loaded: part.served.loadedIn(this) });
      return React.createElement(part.missing);
    }
  };
let made: ReturnType<typeof makeSpot> | undefined;
const spot = () => (made ??= makeSpot());
