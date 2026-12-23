import { EndpointCache } from "./endpointCache";
import type { EndpointInfo } from "./endpointInfo";
import { HttpExecutionContext } from "./httpExecutionContext";
import type { SignalContext } from "./signalContext";

type ExecFn = NonNullable<EndpointInfo["execFn"]>;

/** A list already in the bytes its response carries, handed on only where nothing between reads what it holds. */
export class RowAnswer {
  //? By the handler, not its endpoint: a handler put in its place answers for itself.
  static readonly #byExec = new WeakMap<ExecFn, ExecFn>();
  readonly #text: string;
  constructor(text: string) {
    this.#text = text;
  }

  /** `rowExec` takes the handler's own arguments and answers a `RowAnswer`, or what the handler would. */
  static mark<Info extends EndpointInfo>(endpointInfo: Info, rowExec: ExecFn): Info {
    if (endpointInfo.execFn) RowAnswer.#byExec.set(endpointInfo.execFn, rowExec);
    return endpointInfo;
  }

  /** Not MCP, which masks the answer for an agent, nor a cached endpoint, which stores its value. */
  static execOf({ endpointInfo, origin, ctx }: SignalContext): ExecFn | null {
    const rowExec = endpointInfo.execFn && RowAnswer.#byExec.get(endpointInfo.execFn);
    if (!rowExec || origin !== "http" || EndpointCache.declares(endpointInfo)) return null;
    return ctx.constructor === HttpExecutionContext && ctx.res === Response ? rowExec : null;
  }

  //? The header `Response.json` sets.
  toResponse() {
    return new Response(this.#text, { headers: { "content-type": "application/json;charset=utf-8" } });
  }
}
