import { existsSync } from "node:fs";
import { mkdir, rename } from "node:fs/promises";
import path from "node:path";
import { until } from "../../../pkgs/@akanjs/native/scripts/vm/harness";

/**
 * One running windowsPerson.ps1. It stays between its acts: on the arm64 runner every start of a PowerShell takes more
 * than 20 seconds.
 */
export class WindowsHand {
  static readonly #script = path.join(import.meta.dir, "windowsPerson.ps1");

  readonly #folder: string;
  readonly #start: (args: string[]) => Promise<void>;
  #starts = 0;
  #asked = 0;

  /** `folder` keeps what was asked and answered; `start` runs powershell.exe with these arguments and does not wait. */
  constructor(folder: string, start: (args: string[]) => Promise<void>) {
    this.#folder = folder;
    this.#start = start;
  }

  async ask(act: string, one: string, two: string, timeout: number): Promise<string> {
    const first = this.#asked === 0;
    if (first) await this.#begin();
    const answer = await this.#write({ act, one, two });
    await until(`the answer to "${act} ${one}"`, () => existsSync(answer), timeout + (first ? 120_000 : 0)).catch(
      (error: unknown) => {
        //? It may be stuck in this act for good: the next one is asked of a new one.
        this.#asked = 0;
        throw error;
      },
    );
    const { result, error } = (await Bun.file(answer).json()) as { result?: string; error?: string };
    if (error) throw new Error(error.trim().slice(0, 4_000));
    return result ?? "";
  }

  /** Ends it; a later act starts another, which has the user's environment as it is then. */
  async leave(): Promise<void> {
    if (this.#asked === 0) return;
    await this.#write({ act: "leave", one: "", two: "" });
    this.#asked = 0;
  }

  get #now(): string {
    return path.join(this.#folder, String(this.#starts));
  }

  async #begin(): Promise<void> {
    this.#starts++;
    await mkdir(this.#now, { recursive: true });
    const flags = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass"];
    await this.#start([...flags, "-File", WindowsHand.#script, path.resolve(this.#now)]);
  }

  /** The file that will hold the answer. */
  async #write(request: { act: string; one: string; two: string }): Promise<string> {
    const file = path.join(this.#now, `${++this.#asked}`);
    await Bun.write(`${file}.part`, JSON.stringify(request));
    await rename(`${file}.part`, `${file}.json`);
    return `${file}.answer.json`;
  }
}
