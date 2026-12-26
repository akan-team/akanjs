import { readFileSync, writeFileSync } from "node:fs";

/** A plugin that keeps something on this computer for the person signed in. */
export interface DesktopAccountKeeper {
  /** How much, by the kind of its handler. */
  left(): Record<string, number>;
  /** They signed out, or somebody else signed in: delete it. */
  forget(): void;
}

const keepers = new Set<DesktopAccountKeeper>();
const listeners = new Map<string, (account: string | null) => void>();

/** Returns a function that takes the keeper out again. */
export function keepsForAccount(keeper: DesktopAccountKeeper): () => void {
  keepers.add(keeper);
  return () => void keepers.delete(keeper);
}

/** Tells a plugin who is signed in, each time the page does: the same person again, too. */
export const hearsAccount = (plugin: string, listener: (account: string | null) => void) =>
  void listeners.set(plugin, listener);

/** Whose the kept things are: the last person who signed in, also after their session ended by itself. */
export class DesktopAccountOwner {
  readonly #file: string;
  #owner: string | null;

  constructor(file: string) {
    this.#file = file;
    this.#owner = DesktopAccountOwner.#read(file);
  }

  static #read(file: string): string | null {
    try {
      const { owner } = JSON.parse(readFileSync(file, "utf8")) as { owner?: unknown };
      return typeof owner === "string" ? owner : null;
    } catch {
      return null;
    }
  }

  set(account: string | null, signedOut: boolean) {
    const owner = this.#owner;
    const hasLeft = owner !== null && (signedOut || (account !== null && account !== owner));
    //? The owner is written last: what an ended app or a full disk left of theirs is deleted at the next sign-in.
    if (hasLeft) DesktopAccountOwner.#forget();
    if (account !== null || hasLeft) this.#keep(account);
    for (const listener of listeners.values()) listener(account);
  }

  left(): Record<string, number> {
    return Object.fromEntries(
      [...keepers].flatMap((keeper) => Object.entries(keeper.left())).filter(([, count]) => count > 0),
    );
  }

  /** Every keeper gets its turn, also after one that failed. */
  static #forget() {
    const failures = [...keepers].flatMap((keeper) => {
      try {
        keeper.forget();
        return [];
      } catch (error) {
        return [error];
      }
    });
    if (failures.length) throw failures[0];
  }

  #keep(owner: string | null) {
    if (owner === this.#owner) return;
    writeFileSync(this.#file, JSON.stringify({ owner }), { mode: 0o600 });
    this.#owner = owner;
  }
}
