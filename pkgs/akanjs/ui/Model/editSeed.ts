import { isRscNavigationFromCache } from "akanjs/client";
import { deepObjectify, isRecord } from "akanjs/common";

const EDIT_PAYLOAD_MAX_AGE_MS = 60_000;

interface SeededRecord {
  id: string | null;
  updatedAt?: unknown;
}

export class EditSeed {
  static keyOf(edit: Record<string, unknown>, modelObjKey: string, viewAtKey: string): string {
    const modelObj = edit[modelObjKey] as SeededRecord | undefined;
    if (edit.refName && modelObj)
      // The record's version, not `<model>ViewAt`: that is stamped per fetch, so every refresh would read as new.
      return `edit:${modelObj.id}@${EditSeed.#timeOf(modelObj.updatedAt) ?? EditSeed.#timeOf(edit[viewAtKey])}`;
    return `new:${EditSeed.#stableStringify(deepObjectify(edit, { serializable: true, convertDate: "string" }))}`;
  }

  static isHeld(edit: Record<string, unknown>, modelObjKey: string, form: SeededRecord | null | undefined): boolean {
    const modelObj = edit[modelObjKey] as SeededRecord | undefined;
    const version = EditSeed.#timeOf(modelObj?.updatedAt);
    return version !== null && form?.id === modelObj?.id && EditSeed.#timeOf(form?.updatedAt) === version;
  }

  static isStale(viewAt: unknown): boolean {
    if (isRscNavigationFromCache()) return true;
    return (
      viewAt instanceof Date &&
      !Number.isNaN(viewAt.getTime()) &&
      Date.now() - viewAt.getTime() > EDIT_PAYLOAD_MAX_AGE_MS
    );
  }

  static #timeOf(value: unknown): number | null {
    if (value === null || value === undefined) return null;
    const time = new Date(value as string).getTime();
    return Number.isNaN(time) ? null : time;
  }

  static #stableStringify(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map((item) => EditSeed.#stableStringify(item)).join(",")}]`;
    if (!isRecord(value)) return JSON.stringify(value) ?? "null";
    const entries = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .map((key) => `${JSON.stringify(key)}:${EditSeed.#stableStringify(value[key])}`);
    return `{${entries.join(",")}}`;
  }
}
