export class ProcessExit {
  static #isLeaving = false;

  /** Ends this process. Asked again from inside its own `exit` listeners, it lets them finish. */
  static with(code: number) {
    if (ProcessExit.#isLeaving) return;
    ProcessExit.#isLeaving = true;
    //? Bun skips the listeners that are left when one of them lets waiting work run and a second `process.exit` is in it.
    try {
      process.exit(code);
    } finally {
      ProcessExit.#isLeaving = false;
    }
  }
}
