//* The end of what a child sends over IPC. On Windows its exit can be seen before its last message, so a reader that
//* takes the exit for the end loses that one: the channel's own close comes after everything it carried.
export class ChildChannel {
  static readonly closeGraceMs = 5_000;
  readonly #closed = Promise.withResolvers<void>();
  readonly onDisconnect = () => this.#closed.resolve();

  //? Bounded, for a channel something else holds open after the child is gone.
  async drained(graceMs = ChildChannel.closeGraceMs) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, graceMs);
    });
    await Promise.race([this.#closed.promise, late]);
    clearTimeout(timer);
  }
}
