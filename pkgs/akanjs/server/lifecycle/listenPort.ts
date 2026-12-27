/** @internal */
export class ListenPort {
  static readonly standard = 8282;
  static readonly highest = 65_535;
  static readonly #wsOffset = 10_000;

  //? A compose file passes a variable the host does not have on as an empty one.
  static of(set: number | string | undefined, unset: number): number {
    return set === undefined || String(set).trim() === "" ? unset : Number(set);
  }

  static isOne(port: number): boolean {
    return Number.isInteger(port) && port > 0 && port <= ListenPort.highest;
  }

  static wsBaseOf(port: number): number {
    return port + ListenPort.#wsOffset;
  }

  /** Where replica `idx` takes websockets from its gateway; 0 is any free port, and it tells the gateway which. */
  static wsOf(base: number, idx: number): number {
    const port = base === 0 ? 0 : base + idx;
    return port > ListenPort.highest ? 0 : port;
  }
}
