import { awaitsDevReplay } from "../serverEnv";

//* A backend that starts again boots the base artifact's pages, and the dev host replays the last good pages build to it
//* once it is ready. A tab greeted before that is told a build it never held and then sent the replay as a new save: it
//* reloads for a signal file saved long before, or stays on the boot's page.
export class DevReplay {
  static readonly #maxWaitMs = 15_000;
  #awaited: PromiseWithResolvers<void> | null = null;

  constructor(env: Record<string, string | undefined> = process.env) {
    if (!awaitsDevReplay(env)) return;
    //? Dropped once seen: a server this process spawns would inherit it, and no dev host replays anything to that one.
    delete env.AKAN_DEV_AWAIT_REPLAY;
    this.#awaited = Promise.withResolvers<void>();
    //? The host replays once every replica is ready: one that cannot boot must not keep the pages of the others.
    setTimeout(() => this.end(), DevReplay.#maxWaitMs).unref();
  }

  get taken(): Promise<void> | null {
    return this.#awaited?.promise ?? null;
  }

  end(): void {
    this.#awaited?.resolve();
    this.#awaited = null;
  }
}
