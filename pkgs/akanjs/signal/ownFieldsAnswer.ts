import type { ConstantCls } from "akanjs/constant";
import { isDocumentId } from "akanjs/document";
import type { InjectRegistry, LiveRegistry } from "akanjs/service";
import { mostOwnRows, ownFieldsKey, ownRowsKey } from "../common/ownFieldsAsk";
import { serializeKeys } from "../constant/serialize";
import type { EndpointInfo } from "./endpointInfo";
import { Exception } from "./exception";
import { JsonAnswer } from "./jsonAnswer";
import { ReturnResolver } from "./returnResolver";
import type { SignalContext } from "./signalContext";

type ExecFn = NonNullable<EndpointInfo["execFn"]>;

interface OwnAsk {
  fields: string[];
  ids: string[];
}

/**
 * A live list asked for its reader's own fields of some rows alone, as an event of a row tells what nobody in particular
 * reads in them. It is the list's own endpoint, so whom it refuses and which rows it holds are the list's.
 */
export class OwnFieldsAnswer {
  //? By the handler, as in `RowAnswer`: one put in its place knows nothing of this and answers with its page.
  static readonly #byExec = new WeakMap<ExecFn, (ids: string[]) => ExecFn>();
  static readonly #answered = new WeakMap<SignalContext, OwnAsk>();
  static readonly #ownByServer = new WeakMap<LiveRegistry, WeakMap<EndpointInfo, string[]>>();

  /** `execOf` gives the handler that finds the rows of `ids` which are in the list. */
  static mark<Info extends EndpointInfo>(endpointInfo: Info, execOf: (ids: string[]) => ExecFn): Info {
    if (endpointInfo.execFn) OwnFieldsAnswer.#byExec.set(endpointInfo.execFn, execOf);
    return endpointInfo;
  }

  static execOf(context: SignalContext): ExecFn | null {
    const ask = OwnFieldsAnswer.#askIn(context);
    if (!ask) return null;
    if (!OwnFieldsAnswer.#isServed(ask))
      throw new Exception.BadRequest(`${ownRowsKey} takes the ids of ${mostOwnRows} rows at most`);
    OwnFieldsAnswer.#answered.set(context, ask);
    return OwnFieldsAnswer.#execsOf(context)?.(ask.ids) ?? null;
  }

  static isOf(context: SignalContext) {
    return OwnFieldsAnswer.#answered.has(context);
  }

  /** Whether the call is answered with a field of its caller's own; one that is refused, or names none, is not. */
  static isAskedIn(context: SignalContext, live: LiveRegistry) {
    const ask = OwnFieldsAnswer.#askIn(context);
    return !!ask && OwnFieldsAnswer.#isServed(ask) && OwnFieldsAnswer.#ownOf(context, ask, live).length > 0;
  }

  static #execsOf({ endpointInfo, origin }: SignalContext) {
    return origin === "http" && endpointInfo.execFn ? OwnFieldsAnswer.#byExec.get(endpointInfo.execFn) : undefined;
  }

  static #askIn(context: SignalContext): OwnAsk | null {
    if (!OwnFieldsAnswer.#execsOf(context)) return null;
    const { searchParams } = context.getHttpContext().url;
    const [fields, rows] = [searchParams.get(ownFieldsKey), searchParams.get(ownRowsKey)];
    if (!fields || !rows) return null;
    return { fields: fields.split(","), ids: [...new Set(rows.split(",", mostOwnRows + 1))] };
  }

  static #isServed({ ids }: OwnAsk) {
    return ids.length <= mostOwnRows && ids.every(isDocumentId);
  }

  static #ownOf({ endpointInfo }: SignalContext, { fields }: OwnAsk, live: LiveRegistry) {
    const known = OwnFieldsAnswer.#ownByServer.get(live) ?? new WeakMap<EndpointInfo, string[]>();
    OwnFieldsAnswer.#ownByServer.set(live, known);
    const own =
      known.get(endpointInfo) ??
      ReturnResolver.ownFieldsOf(endpointInfo.returns.returnRef as ConstantCls, live).map(({ key }) => key);
    known.set(endpointInfo, own);
    return own.filter((key) => fields.includes(key));
  }

  /** A field that is everybody's is left out, as is one this server does not know. */
  static async respond(
    signalContext: SignalContext,
    rows: unknown,
    { registry, live }: { registry: InjectRegistry; live: LiveRegistry },
  ) {
    const returnRef = signalContext.endpointInfo.returns.returnRef as ConstantCls;
    const ask = OwnFieldsAnswer.#answered.get(signalContext);
    const keys = ["id", ...(ask ? OwnFieldsAnswer.#ownOf(signalContext, ask, live) : [])];
    const resolved = await ReturnResolver.resolveReturn(rows, {
      ...{ signalContext, returnRef, arrDepth: 1, registry, live },
      keys,
    });
    return JsonAnswer.of((resolved as Record<string, unknown>[]).map((row) => serializeKeys(returnRef, row, keys)));
  }
}
