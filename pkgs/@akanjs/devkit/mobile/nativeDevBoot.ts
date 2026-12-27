import type { NativeAppLineRead } from "./nativeAppLine";

interface BootEvent {
  level: string;
  message: string;
}

/**
 * What a dev boot says: one line once the app is up, and all of it when that failed. A boot that takes long, as the first
 * one does with a shell to compile, says where it is.
 */
export class NativeDevBoot {
  static quietMs = 4000;
  readonly steps: string[] = [];
  readonly lines: NativeAppLineRead[] = [];
  #isLong = false;
  #current: string | null = null;
  readonly #timer: Timer;

  constructor(readonly say: (message: string) => void) {
    this.#timer = setTimeout(() => {
      this.#isLong = true;
      if (this.#current) this.say(this.#current);
    }, NativeDevBoot.quietMs);
  }

  add({ level, message }: BootEvent) {
    this.steps.push(message);
    if (level !== "step") return;
    this.#current = message;
    if (this.#isLong) this.say(message);
  }

  end() {
    clearTimeout(this.#timer);
  }
}
