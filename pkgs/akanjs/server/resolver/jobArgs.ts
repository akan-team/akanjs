import { Binary } from "akanjs/base";
import { deserialize, serialize } from "akanjs/constant";
import type { AkanJob } from "akanjs/service";
import type { ArgInfo } from "../../signal/endpointInfo";

export class JobArgs {
  static queued(key: string, infos: ArgInfo[], values: unknown[]): unknown[] {
    return infos.map((info, idx) => {
      const { argRef, arrDepth, name, option } = info;
      const value = values[idx];
      const kept =
        (argRef as unknown) === Binary
          ? serialize(argRef, arrDepth, value, "object", { nullable: option?.nullable, key: `${key}.${name}` })
          : value;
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
    return deserialize(argRef, arrDepth, value, { key: `${key}.${name}`, nullable: option?.nullable, isKept });
  }

  //? Jobs of 4.0.0 and before hold bytes as JSON makes them: `{"0":104}`, or `{"type":"Buffer","data":[104]}`.
  static #bytesOf(kept: unknown): unknown {
    if (Array.isArray(kept)) return kept.map((item) => JobArgs.#bytesOf(item));
    if (!kept || typeof kept !== "object") return kept;
    const { type, data } = kept as { type?: unknown; data?: unknown };
    return Uint8Array.from((type === "Buffer" && Array.isArray(data) ? data : Object.values(kept)) as number[]);
  }
}
