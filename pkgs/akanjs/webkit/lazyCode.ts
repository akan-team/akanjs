type LazyCodeState = "served" | "late" | "loaded";

//* The code of one lazy piece: fetched once however many draw it, asked again after a failure.
export class LazyCode<Module> {
  readonly #fetch: () => Promise<Module>;
  readonly #listeners = new Set<() => void>();
  #loaded: { module: Module } | null = null;
  #loading: Promise<Module> | null = null;

  constructor(fetch: () => Promise<Module>) {
    this.#fetch = fetch;
  }

  /** What a render that has to match the server's HTML sees. */
  static served = (): LazyCodeState => "served";

  state = (): LazyCodeState => (this.#loaded ? "loaded" : "late");

  get module(): Module | null {
    return this.#loaded?.module ?? null;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  //? A failure is told where the piece is drawn, which fetches it again.
  preload = async (): Promise<void> => {
    await this.#load().catch(() => undefined);
  };

  //? `React.lazy` waits a tick for a promise, settled or not, and draws the fallback meanwhile; it takes the module of
  //? a thenable that answers at once in the same render.
  read(): Promise<Module> {
    const loaded = this.#loaded;
    if (!loaded) return this.#load();
    // eslint-disable-next-line unicorn/no-thenable -- the thenable is the point, see above
    return { then: (resolve: (module: Module) => void) => resolve(loaded.module) } as Promise<Module>;
  }

  #load(): Promise<Module> {
    this.#loading ??= this.#fetch().then(
      (module) => {
        this.#loaded = { module };
        for (const listener of this.#listeners) listener();
        return module;
      },
      (error: unknown) => {
        this.#loading = null;
        throw error;
      },
    );
    return this.#loading;
  }
}
