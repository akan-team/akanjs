import * as React from "react";
import { lostChunkOf, servedAgain, statusOf } from "../client/goneChunk";
import type { LazyCode, LazyFailure } from "./lazyCode";
import { isTakenByApp } from "./partBoundary";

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

const Waiting = ({ loaded }: { loaded: Promise<void> }) => {
  React.use(loaded);
  return null;
};

/** What draws one lazy piece. One whose files were lost keeps its place, and is drawn there once they are in. */
export class LazyPart {
  readonly code: LazyCode<PartModule>;
  readonly fallback: () => React.ReactNode;
  readonly Part: React.LazyExoticComponent<React.ComponentType<PartProps>>;
  #isPursued = false;
  #loaded: Promise<void> | null = null;

  constructor(code: LazyCode<PartModule>, fallback: () => React.ReactNode) {
    this.code = code;
    this.fallback = fallback;
    const place = { default: this.#Place };
    this.Part = React.lazy(() => code.read(typeof window === "undefined" ? undefined : place));
  }

  readonly #Place = (shown: PartProps): React.ReactElement => {
    const isHydrating = React.useSyncExternalStore(
      neverChanges,
      () => false,
      () => true,
    );
    return React.createElement(spot(), { part: this, shown, isHydrating });
  };

  /** For a part React waits for to hydrate, which never mounts to hear of anything. */
  get loaded(): Promise<void> {
    this.#loaded ??= new Promise((resolve) =>
      this.code.subscribe(() => {
        if (this.code.module || !lostChunkOf(this.code.failure?.error)) resolve();
      }),
    );
    return this.#loaded;
  }

  /** Asks while the part stands somewhere, until the files are in or only another document can name them. */
  async pursue(): Promise<void> {
    if (this.#isPursued) return;
    this.#isPursued = true;
    for (let turn = 0; !this.code.module; turn++) {
      const error = this.code.failure?.error;
      const url = lostChunkOf(error);
      if (!url) break;
      const isGone = (await statusOf(url)) === 404;
      if (isGone || turn === 0) LazyPart.tell(error);
      if (isGone || !(await servedAgain(() => (this.code.isWanted ? [url] : []), turn))) break;
      await this.code.preload();
    }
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
      else if (!this.state.failure) void code.preload();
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
      }
      return isHydrating ? React.createElement(Waiting, { loaded: part.loaded }) : part.fallback();
    }
  };
let made: ReturnType<typeof makeSpot> | undefined;
const spot = () => (made ??= makeSpot());
