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

/**
 * A live list asked for its reader's own fields of some rows alone, as an event of a row tells what nobody in particular
 * reads in them. It is the list's own endpoint, so whom it refuses and which rows it holds are the list's.
 */
export class OwnFieldsAnswer {
  //? By the handler, as in `RowAnswer`: one put in its place knows nothing of this and answers with its page.
  static readonly #byExec = new WeakMap<ExecFn, (ids: string[]) => ExecFn>();
  static readonly #asked = new WeakMap<SignalContext, string[]>();

  /** `execOf` gives the handler that finds the rows of `ids` which are in the list. */
  static mark<Info extends EndpointInfo>(endpointInfo: Info, execOf: (ids: string[]) => ExecFn): Info {
    if (endpointInfo.execFn) OwnFieldsAnswer.#byExec.set(endpointInfo.execFn, execOf);
    return endpointInfo;
  }

  static execOf(context: SignalContext): ExecFn | null {
    const execOf = context.endpointInfo.execFn && OwnFieldsAnswer.#byExec.get(context.endpointInfo.execFn);
    if (!execOf || context.origin !== "http") return null;
    const { searchParams } = context.getHttpContext().url;
    const [fields, rows] = [searchParams.get(ownFieldsKey), searchParams.get(ownRowsKey)];
    if (!fields || !rows) return null;
    const ids = [...new Set(rows.split(",", mostOwnRows + 1))];
    if (ids.length > mostOwnRows || !ids.every(isDocumentId))
      throw new Exception.BadRequest(`${ownRowsKey} takes the ids of ${mostOwnRows} rows at most`);
    OwnFieldsAnswer.#asked.set(context, fields.split(","));
    return execOf(ids);
  }

  static isOf(context: SignalContext) {
    return OwnFieldsAnswer.#asked.has(context);
  }

  /** A field that is everybody's is left out, as is one this server does not know. */
  static async respond(
    signalContext: SignalContext,
    rows: unknown,
    { registry, live }: { registry: InjectRegistry; live: LiveRegistry },
  ) {
    const returnRef = signalContext.endpointInfo.returns.returnRef as ConstantCls;
    const asked = OwnFieldsAnswer.#asked.get(signalContext) ?? [];
    const own = ReturnResolver.ownFieldsOf(returnRef, live).flatMap(({ key }) => (asked.includes(key) ? [key] : []));
    const keys = ["id", ...own];
    const resolved = await ReturnResolver.resolveReturn(rows, {
      ...{ signalContext, returnRef, arrDepth: 1, registry, live },
      keys,
    });
    return JsonAnswer.of((resolved as Record<string, unknown>[]).map((row) => serializeKeys(returnRef, row, keys)));
  }
}
