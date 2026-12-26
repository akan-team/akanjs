declare global {
  var __AKAN_READ_ROUND__: number | undefined;
}

/**
 * The rounds a tab reads in. A refresh or a retry begins one, and what is read in it joins no request sent before:
 * that one may hang until its timeout, or answer with what held before the visitor asked again.
 */
export class ReadRound {
  //? On `globalThis`: the router and the fetch client may each be bundled with a copy of this module.
  static get current(): number {
    return globalThis.__AKAN_READ_ROUND__ ?? 0;
  }

  static begin() {
    globalThis.__AKAN_READ_ROUND__ = ReadRound.current + 1;
  }

  static anew(ask: () => void) {
    return () => {
      ReadRound.begin();
      ask();
    };
  }
}
