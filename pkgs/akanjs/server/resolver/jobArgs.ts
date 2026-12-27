import { Binary, type Cls, getNonArrayModel } from "akanjs/base";
import { type ConstantCls, ConstantRegistry, deserialize, serialize } from "akanjs/constant";
import type { AkanJob } from "akanjs/service";
import { FieldPlan } from "../../constant/fieldPlan";
import { jsonValueOf, mapEntriesOf } from "../../constant/mapEntries";
import type { ArgInfo } from "../../signal/endpointInfo";

export class JobArgs {
  static queued(key: string, infos: ArgInfo[], values: unknown[]): unknown[] {
    return infos.map((info, idx) => {
      const { argRef, arrDepth, name, option } = info;
      const value = values[idx];
      const kept =
        (argRef as unknown) === Binary
          ? serialize(argRef, arrDepth, value, "object", { nullable: option?.nullable, key: `${key}.${name}` })
          : jsonValueOf(value);
      //? Read only to throw here, at the caller, what the worker would refuse, and what it fills in for an older job.
      JobArgs.#read(key, info, kept);
      return kept;
    });
  }

  static of(key: string, infos: ArgInfo[], { data }: AkanJob): unknown[] {
    const kept = Array.isArray(data) ? (data as unknown[]) : data === undefined ? [] : [data];
    return infos.map((info, idx) => JobArgs.#read(key, info, kept[idx], { isKept: true }));
  }

  static #read(
    key: string,
    { argRef, arrDepth, name, option }: ArgInfo,
    kept: unknown,
    { isKept }: { isKept?: boolean } = {},
  ): unknown {
    const value = (argRef as unknown) === Binary ? JobArgs.#bytesOf(kept) : kept;
    const read = deserialize(argRef, arrDepth, value, { key: `${key}.${name}`, nullable: option?.nullable, isKept });
    return JobArgs.#withMaps(argRef as Cls, read);
  }

  //? `deserialize` answers a Map field as a plain object; a handler's types say `Map`, as an endpoint's handler gets.
  static #withMaps(ref: Cls | undefined, value: unknown, of?: unknown): unknown {
    if (value === null || value === undefined) return value;
    if (Array.isArray(value)) return value.map((item) => JobArgs.#withMaps(ref, item, of));
    if ((ref as unknown) === Map) {
      const [itemRef] = getNonArrayModel(of as Cls | undefined);
      return new Map(mapEntriesOf(value).map(([key, item]) => [key, JobArgs.#withMaps(itemRef, item)]));
    }
    if (!ref || !ConstantRegistry.isScalar(ref)) return value;
    const fields = value as Record<string, unknown>;
    return Object.fromEntries(
      FieldPlan.of(ref as ConstantCls).entries.map(({ key, field }) => [
        key,
        JobArgs.#withMaps(field.modelRef, fields[key], field.of),
      ]),
    );
  }

  //? Jobs of 4.0.0 and before hold bytes as JSON makes them: `{"0":104}`, or `{"type":"Buffer","data":[104]}`.
  static #bytesOf(kept: unknown): unknown {
    if (Array.isArray(kept)) return kept.map((item) => JobArgs.#bytesOf(item));
    if (!kept || typeof kept !== "object") return kept;
    const { type, data } = kept as { type?: unknown; data?: unknown };
    return Uint8Array.from((type === "Buffer" && Array.isArray(data) ? data : Object.values(kept)) as number[]);
  }
}
