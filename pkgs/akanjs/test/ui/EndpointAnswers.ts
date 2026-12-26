import { ConstantRegistry, serialize } from "akanjs/constant";
import type { FetchBridge, FetchBridgeCall, FetchClient } from "akanjs/fetch";
import type { SerializedReturns } from "akanjs/signal";
import { UPLOAD_HANDLER_KEY } from "../../fetch/client/uploadCall";

/** What each endpoint answers, by its name on `fetch`: a value, or a function of the arguments that may throw an `Err`. */
export interface Answers {
  [endpoint: string]: unknown;
}

/** Stands where the network is: every endpoint a page calls is answered here, by the test. */
export class EndpointAnswers implements FetchBridge {
  #answers: Answers = {};
  #calls: { name: string; args: unknown[] }[] = [];
  readonly #unanswered = new Map<string, (() => void)[]>();
  /** Counts each call made and each one settled, so whoever waits sees that something still moves. */
  moves = 0;

  give(answers: Answers) {
    this.#answers = { ...this.#answers, ...answers };
    for (const [name, goOn] of this.#unanswered) {
      if (!this.#has(name)) continue;
      this.#unanswered.delete(name);
      for (const each of goOn) each();
    }
  }

  callsOf(name: string) {
    return this.#calls.filter((call) => call.name === name).map(({ args }) => args);
  }

  forget() {
    this.#answers = {};
    this.#calls = [];
    this.#unanswered.clear();
  }

  assertAnswered() {
    if (!this.#unanswered.size) return;
    const names = [...this.#unanswered.keys()];
    this.#unanswered.clear();
    throw new Error(
      `The page called ${names.join(", ")}, which this test does not answer. Name ${names.length > 1 ? "them" : "it"} in mount's options: { answers: { ${names.map((name) => `${name}: …`).join(", ")} } }`,
    );
  }

  async call({ key, args, returns }: FetchBridgeCall) {
    return EndpointAnswers.#sent(returns, await this.#ask(key, Object.values(args)));
  }

  //? `fetch` sends a message over the socket and a file as a form, neither of which a bridge is asked for.
  attach({ handler, serializedSignal }: FetchClient) {
    for (const { endpoint } of Object.values(serializedSignal))
      for (const [name, { type }] of Object.entries(endpoint))
        if (type === "message") handler[name] = (...args: unknown[]) => void this.#ask(name, args);
    handler[UPLOAD_HANDLER_KEY] = (name, ...args) => this.#ask(name as string, args);
  }

  #has(name: string) {
    return Object.hasOwn(this.#answers, name);
  }

  async #ask(name: string, args: unknown[]) {
    this.moves += 1;
    this.#calls.push({ name, args });
    //? Held, not rejected: the page's own `catch` might show it as any other failure, and a call made on the way to
    //? `mount`, as `init={fetch.initTaskInPublic().taskInitInPublic}` makes, gets the answers `mount` brings.
    if (!this.#has(name))
      await new Promise<void>((resolve) =>
        this.#unanswered.set(name, [...(this.#unanswered.get(name) ?? []), resolve]),
      );
    const answer = this.#answers[name];
    try {
      return await (typeof answer === "function" ? (answer as (...args: unknown[]) => unknown)(...args) : answer);
    } finally {
      this.moves += 1;
    }
  }

  //? As the wire carries it: the page must not get the test's own object, nor a value JSON has no way to write.
  static #sent({ refName, modelType, arrDepth = 0, nullable }: SerializedReturns, answer: unknown): unknown {
    if (answer === null || answer === undefined) return null;
    const model = modelType && ConstantRegistry.getModelRef(refName, modelType);
    const sentOf = (value: unknown, depth: number): unknown => {
      if (depth && Array.isArray(value)) return value.map((item) => sentOf(item, depth - 1));
      if (model && value instanceof model) return serialize(model, 0, value, "object", { nullable });
      return ArrayBuffer.isView(value) ? value : (JSON.parse(JSON.stringify(value)) as unknown);
    };
    return sentOf(answer, arrDepth);
  }
}
