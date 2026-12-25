import { isRecord } from "akanjs/common";
import {
  type ConstantCls,
  FieldPlan,
  type FieldPlanEntry,
  InputParser,
  serializeCarried,
  stripSecrets,
} from "akanjs/constant";
import { Err } from "akanjs/dictionary";
import { isDocumentId } from "akanjs/document";
import type { DatabaseService } from "akanjs/service";
import { type ChangedFields, changedFieldsKey, namesOfChanged } from "../common/changedFields";
import { stableStringify } from "../common/stableHash";
import type { EndpointInfo } from "./endpointInfo";
import type { InternalArg } from "./internalArg";
import type { SignalArgs } from "./signalArgs";
import type { SignalContext } from "./signalContext";

type Fields = Record<string, unknown>;

interface Rebased {
  data: Fields;
  untouched: string[];
  /** Changed by its caller from a value that is stored no longer. */
  overwritten: string[];
}

interface UpdateTarget {
  refName: string;
  input: ConstantCls;
}

/**
 * `update<Model>(id, data)` of a caller that says which fields it changed. The others are read as they are stored by
 * now, before a guard or a hook sees them, so nobody writes back a value they had only read; what a caller must send
 * and left out is filled the same way.
 */
export class ModelUpdate {
  static readonly #targets = new WeakMap<EndpointInfo, UpdateTarget>();
  static readonly #calls = new WeakMap<SignalContext, Rebased & { sent: unknown[] }>();

  static mark<Info extends EndpointInfo>(target: UpdateTarget, endpointInfo: Info): Info {
    ModelUpdate.#targets.set(endpointInfo, target);
    return endpointInfo;
  }

  static untouchedOf(context: SignalContext): string[] {
    return ModelUpdate.#calls.get(context)?.untouched ?? [];
  }

  /** What tells one call from another: the stored values standing in for some of its arguments may differ by its retry. */
  static sentArgsOf(context: SignalContext): unknown[] {
    return ModelUpdate.#calls.get(context)?.sent ?? context.args;
  }

  static async rebase(context: SignalContext, args: SignalArgs) {
    const target = ModelUpdate.#targets.get(context.endpointInfo);
    if (!target) return;
    await args.replace(async ([id, data, ...rest]) => {
      if (!isRecord(data) || typeof id !== "string" || !isDocumentId(id)) return null;
      const update = new ModelUpdate(target, data, ModelUpdate.#changedOf(context));
      if (!update.#needsStored) return null;
      const service = context.getService<DatabaseService>(target.refName);
      const stored = (await service.__databaseModel.__load(id)) as Fields | null;
      const rebased = stored ? update.#onto(stored) : { data, untouched: [], overwritten: [] };
      ModelUpdate.#calls.set(context, { ...rebased, sent: [id, data, ...rest] });
      return [id, rebased.data, ...rest];
    });
  }

  //? After the guards: a caller they refuse must not learn whether a value is the stored one.
  static refuseOverwrite(context: SignalContext) {
    const overwritten = ModelUpdate.#calls.get(context)?.overwritten;
    if (overwritten?.length) throw new Err.Conflict("base.error.changedMeanwhile", { field: overwritten.join(", ") });
  }

  static #changedOf(context: SignalContext): ChangedFields | null {
    const { body } = context.getHttpContext();
    const changed = Object.hasOwn(body, changedFieldsKey) ? body[changedFieldsKey] : null;
    return Array.isArray(changed) || isRecord(changed) ? changed : null;
  }

  static #wireOf(input: ConstantCls, { key, field }: FieldPlanEntry, stored: Fields): unknown {
    if (stored[key] === undefined) return field.nullable ? null : undefined;
    try {
      return JSON.parse(JSON.stringify(serializeCarried(input, { [key]: stored[key] })[key])) as unknown;
    } catch {
      //? A row written before the field took its present type: what the caller sent stands, as it would have.
      return undefined;
    }
  }

  readonly #input: ConstantCls;
  readonly #data: Fields;
  readonly #changed: ChangedFields | null;
  readonly #taken: FieldPlanEntry[] = [];
  readonly #untouched: string[] = [];

  private constructor({ input }: UpdateTarget, data: Fields, changed: ChangedFields | null) {
    this.#input = input;
    this.#data = data;
    this.#changed = changed;
    const names = changed && new Set(namesOfChanged(changed));
    for (const entry of FieldPlan.of(input).entries) {
      const isAbsent = data[entry.key] === undefined;
      if (
        entry.kind === "computed" ||
        (isAbsent ? !InputParser.isRequired(entry.field) : !names || names.has(entry.key))
      )
        continue;
      //? No answer carries a hidden or secret field, so a form holds nothing to compare: it is left out of the write alone.
      if (entry.kind === "masked") this.#untouched.push(entry.key);
      else this.#taken.push(entry);
    }
  }

  get #needsStored() {
    return this.#taken.length > 0 || this.#untouched.length > 0 || isRecord(this.#changed);
  }

  #onto(stored: Fields): Rebased {
    const data = { ...this.#data };
    for (const entry of this.#taken) {
      const value = ModelUpdate.#wireOf(this.#input, entry, stored);
      if (value === undefined) continue;
      data[entry.key] = value;
      this.#untouched.push(entry.key);
    }
    const overwritten = isRecord(this.#changed) ? this.#overwrittenOf(this.#changed, stored) : [];
    return { data, untouched: this.#untouched, overwritten };
  }

  #overwrittenOf(read: Fields, stored: Fields) {
    return FieldPlan.of(this.#input).entries.flatMap((entry) => {
      if (!Object.hasOwn(read, entry.key) || entry.kind === "masked" || entry.kind === "computed") return [];
      const now = this.#textOf(entry.key, ModelUpdate.#wireOf(this.#input, entry, stored));
      const isExpected = [read, this.#data].some((sent) => this.#textOf(entry.key, sent[entry.key]) === now);
      return isExpected ? [] : [entry.key];
    });
  }

  //? Without the hidden parts of an embedded value, which its reader never had.
  #textOf(key: string, value: unknown) {
    return stableStringify(stripSecrets(this.#input, { [key]: value }));
  }
}

/** The fields of an `update<Model>` its caller left as they were, for the generated handler alone. */
export class UntouchedFields implements InternalArg<string[]> {
  getArg(context: SignalContext) {
    return ModelUpdate.untouchedOf(context);
  }
}
