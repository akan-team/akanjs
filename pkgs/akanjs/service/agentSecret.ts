import { hkdfSync, randomBytes } from "node:crypto";

//? Every replica that answers for the app holds the same model API key and nobody outside does, so it stands for the
//? app's servers together. Used only through a one-way derivation with a label of its own, never as a key itself.
/** @internal */
export class AgentSecret {
  //? A gateway that checks no key is given a word such as `none`, which anybody would guess.
  static readonly minLength = 32;
  static readonly #own = randomBytes(32).toString("hex");
  static #shared: string | null = null;
  static readonly #keys = new Map<string, Buffer>();

  static use(apiKey: string | undefined) {
    AgentSecret.#shared = apiKey && apiKey.length >= AgentSecret.minLength ? apiKey : null;
    AgentSecret.#keys.clear();
  }

  /** The same 32 bytes in every process of the app; without a shared secret, in this process alone. */
  static keyFor(label: string): Buffer {
    const kept = AgentSecret.#keys.get(label);
    if (kept) return kept;
    const scope = [label, process.env.AKAN_PUBLIC_APP_NAME ?? "", process.env.AKAN_PUBLIC_ENV ?? ""];
    const secret = AgentSecret.#shared ?? AgentSecret.#own;
    const key = Buffer.from(hkdfSync("sha256", secret, "", JSON.stringify(scope), 32));
    AgentSecret.#keys.set(label, key);
    return key;
  }
}
