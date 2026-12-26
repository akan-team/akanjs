type LazyCodeState = "served" | "late" | "loaded";

export interface LazyFailure {
  error: unknown;
  at: number;
}

//* The code of one lazy piece: fetched once however many draw it, asked again after a failure.
export class LazyCode<Module> {
  readonly #fetch: () => Promise<Module>;
  readonly #listeners = new Set<() => void>();
  #loaded: { module: Module } | null = null;
  #loading: Promise<Module> | null = null;
  #failure: LazyFailure | null = null;

  constructor(fetch: () => Promise<Module>) {
    this.#fetch = fetch;
  }

  /** What a render that has to match the server's HTML sees. */
  static served = (): LazyCodeState => "served";

  state = (): LazyCodeState => (this.#loaded ? "loaded" : "late");

  get module(): Module | null {
    return this.#loaded?.module ?? null;
  }

  /** The last one, which listeners hear of too. */
  get failure(): LazyFailure | null {
    return this.#failure;
  }

  /** The same, or a render that hangs on a fetch and has not come to listen. */
  isAwaited(besides: number): boolean {
    return this.isWanted(besides) || (!this.#loaded && !!this.#loading);
  }

  /** Whether more than so many listeners still wait for it. */
  isWanted(besides: number): boolean {
    return !this.#loaded && this.#listeners.size > besides;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Has whoever draws the piece look at it anew. */
  tell = (): void => {
    for (const listener of this.#listeners) listener();
  };

  //? A failure is told where the piece is drawn, which fetches it again.
  preload = async (): Promise<void> => {
    await this.#load().catch(() => undefined);
  };

  //? `React.lazy` waits a tick for a promise, settled or not, and draws the fallback meanwhile; it takes the module of
  //? a thenable that answers at once in the same render.
  /** With `instead`, what stands in for the module when it cannot be had: `React.lazy` keeps a rejection for good. */
  read(instead?: Module): Promise<Module> {
    const loaded = this.#loaded;
    if (loaded) return LazyCode.#thenable((resolve) => resolve(loaded.module));
    const loading = this.#load();
    return instead ? LazyCode.#thenable((resolve) => void loading.then(resolve, () => resolve(instead))) : loading;
  }

  static #thenable<Module>(then: (resolve: (module: Module) => void) => void): Promise<Module> {
    // eslint-disable-next-line unicorn/no-thenable -- the thenable is the point, see `read`
    return { then } as Promise<Module>;
  }

  #load(): Promise<Module> {
    this.#loading ??= this.#fetch().then(
      (module) => {
        this.#loaded = { module };
        this.tell();
        return module;
      },
      (error: unknown) => {
        this.#loading = null;
        this.#failure = { error, at: Date.now() };
        this.tell();
        throw error;
      },
    );
    return this.#loading;
  }
}
