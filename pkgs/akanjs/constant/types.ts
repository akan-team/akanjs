import { type Dayjs, DEFAULT_VALUE, type GetStateObject } from "akanjs/base";

export type QueryOf<_T = any> = any;

export type ConstantType = "input" | "object" | "full" | "light" | "insight" | "scalar";

type ObjectToId<O, Unset> = O extends BaseObject
  ? string
  : O extends BaseObject[]
    ? string[]
    : O extends Dayjs
      ? Dayjs
      : O extends object
        ? DocumentModel<O, Unset>
        : O;

type Docify<T, Unset, _StateKeys extends keyof GetStateObject<T> = keyof GetStateObject<T>> = unknown extends T
  ? T
  : { [K in _StateKeys as null extends T[K] ? never : K]-?: ObjectToId<NonNullable<T[K]>, Unset> } & {
      [K in _StateKeys as null extends T[K] ? K : never]?: ObjectToId<NonNullable<T[K]>, Unset> | Unset | undefined;
    };
export type DocumentModel<T, Unset = undefined> = unknown extends T
  ? T
  : T extends (infer S)[]
    ? DocumentModel<S, Unset>[]
    : T extends string | number | boolean | Dayjs | File | Uint8Array
      ? T
      : T extends Map<infer K, infer V>
        ? Map<K, DocumentModel<V, Unset>>
        : Docify<T, Unset>;
export type ServerReturnModel<T> = DocumentModel<T, null>;
//? A received Binary is decoded from base64, so it is never a SharedArrayBuffer view; one the server sends may be.
export type ServerArgModel<T> = unknown extends T
  ? T
  : T extends Uint8Array
    ? Uint8Array<ArrayBuffer>
    : T extends (infer S)[]
      ? ServerArgModel<S>[]
      : DocumentModel<T>;

export type FieldState<T> = T extends { id: string } ? T | null : T;
export type DefaultOf<S> = {
  [K in keyof S as S[K] extends (...args: never[]) => unknown ? never : K extends "prototype" ? never : K]: FieldState<
    S[K]
  >;
};

export type DefaultOfSchema<Schema, RelationKey = never> = [RelationKey] extends [never]
  ? Schema
  : {
      [K in keyof Schema]: Schema[K] | (K extends RelationKey ? null : never);
    };

/** @internal */
export type GetPlainObject<T, O extends string> = Omit<
  {
    [
      K in keyof T as T[K] extends (...args: never[]) => unknown
        ? never
        : K extends "set" | "save" | "refresh"
          ? never
          : K
    ]: T[K];
  },
  O
>;

export class BaseObject {
  declare id: string;
  declare createdAt: Dayjs;
  declare updatedAt: Dayjs;
  declare removedAt: Dayjs | null;
}
export class BaseInsight {
  declare count: number;
}

// The projection a `LightFile` carries, so a field declared `field(LightFile)` feeds the upload UI too.
export interface ProtoLightFile {
  id: string;
  filename: string;
  abstractData: string | null;
  imageSize: [number, number];
  progress?: number | null;
  url: string;
  size: number;
  status: string;
  createdAt: Dayjs;
  updatedAt: Dayjs;
  removedAt: Dayjs | null;
}

export interface ProtoFile extends ProtoLightFile {
  progress: number | null;
  mimetype: string;
  encoding: string;
  origin: string | null;
  lastModifiedAt: Dayjs;
}

export interface ProtoAppInfo {
  appId: string | null;
  appName: string;
  deviceId: string | null;
  platform: "ios" | "android" | null;
  major: number;
  minor: number;
  patch: number;
  branch: string;
  buildNum: string | null;
  versionOs: string | null;
  isEmulator: boolean | null;
}

export interface ProtoPatch {
  source: ProtoFile;
  build: ProtoFile;
  appBuild: ProtoFile | null;
  status: "active" | "expired";
  at: Dayjs;
}

/** @internal */
export const DEFAULT_PAGE_SIZE = 20;
/**
 * The most rows one list request may take: the page size is client input, so without a ceiling one request could
 * read the whole table, and `LIMIT 0`/`-1` reaches SQLite as no limit at all.
 */
export const MAX_PAGE_SIZE = 500;

/** @internal Clamps a caller-supplied page size into `[1, MAX_PAGE_SIZE]`, falling back to `DEFAULT_PAGE_SIZE`. */
export const resolvePageLimit = (limit: unknown, fallback: number = DEFAULT_PAGE_SIZE): number => {
  const asked = Math.trunc(Number(limit));
  if (!Number.isFinite(asked) || asked <= 0) return Math.min(fallback, MAX_PAGE_SIZE);
  return Math.min(asked, MAX_PAGE_SIZE);
};

/** @internal Clamps an offset to a non-negative integer; a negative `OFFSET` is silently read as zero by the database. */
export const resolvePageSkip = (skip: unknown): number => {
  const asked = Math.trunc(Number(skip));
  return Number.isFinite(asked) && asked > 0 ? asked : 0;
};
export type NonFunctionalKeys<T> = {
  [K in keyof T]: T[K] extends (...args: never[]) => unknown ? never : K;
}[keyof T];

/** What a required date without a default holds in a new form until one is chosen: `form.at.isSame(unsetDate)`. */
export const unsetDate: Dayjs = Date[DEFAULT_VALUE];
