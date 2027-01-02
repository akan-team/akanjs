import { getEnv } from "akanjs/base";
import { deepObjectify, isDayjs, Logger } from "akanjs/common";
import { ConstantRegistry, immerify, stripSecrets } from "akanjs/constant";
import { sessionIdentity, sessionPerson } from "../client/sessionIdentity";
import { signedOutKeyOf } from "../client/storageKeys";
import { pageStorage } from "../common/pageStorage";
import { hash8, stableStringify } from "../common/stableHash";
import type { DraftState } from "./state";

const DRAFT_PREFIX = "akan.draft";
/** Deliberately not under `DRAFT_PREFIX`, so the sweep's own prefix walk never picks these bookkeeping keys up. */
const ACCOUNT_PREFIX = "akan.draft-account";
//? What releases before 4.0.1 marked, with a hash of the whole token. A page of one that is still open clears the
//? drafts of any other mark it finds there, so the mark of today is kept beside it.
const IDENTITY_PREFIX = "akan.draft-identity";
const DRAFT_VERSION = 1;
const MAX_DRAFT_CHARS = 256_000;
const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_DRAFTS_PER_IDENTITY = 30;

const RECORD_STAMPS = new Set(["createdAt", "updatedAt", "removedAt"]);

/** @internal */
export interface DraftRecord {
  v: number;
  /** ISO. Drives both the "n minutes ago" label and the TTL/LRU sweep. */
  savedAt: string;
  /** The `updatedAt` the edited record carried when the draft was taken, or null for a new form. */
  baseUpdatedAt: string | null;
  /** Hash of the form as it was before anything was typed. */
  baseHash?: string;
  form: Record<string, unknown>;
  /** The fields a restore brings back: those that differ from the stored record, or a new form without its seed's dates. */
  changed?: string[];
  /** The `Idempotency-Key` of a save of this very form whose answer has not come. */
  saveKey?: string;
}

interface NewScopeInput {
  /** Only what the caller passed — never the result of merging it into `default<Model>`, whose date defaults rotate. */
  seed: object | undefined;
  modal: string;
  sliceName: string;
  routePath: string;
}

/** The record under a key at once, for a step that cannot wait; one that cannot be read is taken away. */
export const draftRecordAt = (key: string): DraftRecord | null => {
  const storage = pageStorage("localStorage");
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(key);
  } catch {
    // Reading can throw where writing did not; treat it as no draft.
    return null;
  }
  if (!raw) return null;
  try {
    const record = JSON.parse(raw) as DraftRecord;
    if (record.v === DRAFT_VERSION && record.form) return record;
  } catch {
    // Falls through to the removal, as a record of another version does.
  }
  void DraftStore.remove(key);
  return null;
};

/** @internal Storage methods are async although localStorage is not, so the backend can move to IndexedDB unchanged. */
export class DraftStore {
  static #warnedKeys = new Set<string>();
  /** When this page's last record under a key was saved, which tells it from one of another tab. */
  static readonly #written = new Map<string, number>();
  static #persistenceRequested = false;

  // Dates are dropped (a date default would rotate the key) and relations collapse to ids (the rest is display data).
  static #canonicalSeed(value: unknown, depth = 0): unknown {
    if (value === null || value === undefined || typeof value === "function") return undefined;
    if (value instanceof Date || isDayjs(value)) return undefined;
    if (Array.isArray(value))
      return value.map((item) => DraftStore.#canonicalSeed(item, depth + 1)).filter((item) => item !== undefined);
    if (typeof value !== "object") return value;
    const source = value as Record<string, unknown>;
    if (depth > 0 && typeof source.id === "string") return source.id;
    const entries = Object.keys(source)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .map((key) => [key, DraftStore.#canonicalSeed(source[key], depth + 1)] as const)
      .filter(([, item]) => item !== undefined);
    return Object.fromEntries(entries);
  }

  static identity(): string {
    return sessionPerson();
  }

  static editScope(modelId: string): string {
    return `id:${modelId}`;
  }

  static newScope({ seed, modal, sliceName, routePath }: NewScopeInput): string {
    const canonical = stableStringify(DraftStore.#canonicalSeed(seed ?? {}));
    return `new:${hash8(`${canonical}|${modal}|${sliceName}|${routePath}`)}`;
  }

  static keyOf(refName: string, scope: string, identity: string = DraftStore.identity()): string {
    return `${DRAFT_PREFIX}.${getEnv().appName}.${identity}.${refName}.${scope}`;
  }

  static encodeForm(refName: string, form: object): Record<string, unknown> {
    const modelRef = ConstantRegistry.getDatabase(refName).full;
    const plain = deepObjectify(form, { serializable: true, convertDate: "string" }) as object;
    return stripSecrets(modelRef, plain) as Record<string, unknown>;
  }

  static decodeForm(refName: string, plain: Record<string, unknown>): object {
    const modelRef = ConstantRegistry.getDatabase(refName).full;
    return immerify(modelRef, new modelRef().set(plain) as object);
  }

  static formHash(refName: string, form: object): string {
    return hash8(stableStringify(DraftStore.encodeForm(refName, form)));
  }

  /** Ignores the record stamps, which a form's own save moves. */
  static contentHash(encoded: Record<string, unknown>): string {
    const content = Object.fromEntries(Object.entries(encoded).filter(([key]) => !RECORD_STAMPS.has(key)));
    return hash8(stableStringify(content));
  }

  static async read(key: string): Promise<DraftRecord | null> {
    return draftRecordAt(key);
  }

  static async write(key: string, record: DraftRecord): Promise<void> {
    const storage = pageStorage("localStorage");
    if (!storage) return;
    const raw = JSON.stringify(record);
    const savedAt = new Date(record.savedAt).getTime();
    if (raw.length > MAX_DRAFT_CHARS) {
      DraftStore.#warnOnce(key, `Form draft not saved: ${raw.length} chars is over the ${MAX_DRAFT_CHARS} cap`);
      return;
    }
    try {
      storage.setItem(key, raw);
      DraftStore.#written.set(key, savedAt);
      DraftStore.#requestPersistence();
      return;
    } catch {
      // Quota: this may evict its own oldest draft and nothing else on the origin.
    }
    if (!(await DraftStore.#evictOldest(key))) return;
    try {
      storage.setItem(key, raw);
      DraftStore.#written.set(key, savedAt);
    } catch {
      DraftStore.#warnOnce(key, "Form draft not saved: storage quota is exhausted");
    }
  }

  static async remove(key: string): Promise<void> {
    const storage = pageStorage("localStorage");
    if (!storage) return;
    try {
      storage.removeItem(key);
    } catch {
      // Nothing to do: the draft is unreachable either way.
    }
  }

  /** When the record under the key was saved, where this page wrote it or read it into the form. */
  static ownSavedAt({ key, appliedAt, pending }: Pick<DraftState, "key" | "appliedAt" | "pending">): number | null {
    const storage = pageStorage("localStorage");
    const savedAt = storage && DraftStore.#savedAtOf(storage, key);
    const own = [DraftStore.#written.get(key), appliedAt?.getTime(), pending?.savedAt.getTime()];
    return savedAt !== null && own.includes(savedAt) ? savedAt : null;
  }

  /** One that another tab wrote under the key since stays. */
  static async removeOwn(draft: Pick<DraftState, "key" | "appliedAt" | "pending">): Promise<void> {
    if (DraftStore.ownSavedAt(draft) !== null) await DraftStore.remove(draft.key);
  }

  /** Every draft held for one identity. Called on sign-out, so a shared device leaves nothing for the next user. */
  static async removeIdentity(identity: string = DraftStore.identity()): Promise<void> {
    const prefix = `${DRAFT_PREFIX}.${getEnv().appName}.${identity}.`;
    for (const key of DraftStore.#keysUnder(prefix)) await DraftStore.remove(key);
  }

  static async sweep(): Promise<void> {
    const storage = pageStorage("localStorage");
    if (!storage) return;
    const appPrefix = `${DRAFT_PREFIX}.${getEnv().appName}.`;
    const now = Date.now();
    const byIdentity = new Map<string, { key: string; savedAt: number }[]>();
    for (const key of DraftStore.#keysUnder(appPrefix)) {
      const savedAt = DraftStore.#savedAtOf(storage, key);
      if (savedAt === null || now - savedAt > DRAFT_TTL_MS) {
        await DraftStore.remove(key);
        continue;
      }
      const identity = key.slice(appPrefix.length).split(".")[0] ?? "anon";
      const bucket = byIdentity.get(identity) ?? [];
      bucket.push({ key, savedAt });
      byIdentity.set(identity, bucket);
    }
    for (const bucket of byIdentity.values()) {
      if (bucket.length <= MAX_DRAFTS_PER_IDENTITY) continue;
      bucket.sort((a, b) => a.savedAt - b.savedAt);
      for (const entry of bucket.slice(0, bucket.length - MAX_DRAFTS_PER_IDENTITY)) await DraftStore.remove(entry.key);
    }
  }

  /**
   * Removes the previous identity's drafts once another signs in or it signed out; `anon`'s are never removed. A session
   * that ended by itself leaves them: a refused save is often what tells its person.
   */
  static async reconcileIdentity(): Promise<void> {
    const storage = pageStorage("localStorage");
    if (!storage) return;
    const { appName } = getEnv();
    const signedOutKey = signedOutKeyOf(appName);
    const current = DraftStore.identity();
    try {
      const hasSignedOut = storage.getItem(signedOutKey) !== null;
      if (current === "anon" && !hasSignedOut) return;
      for (const mark of [IDENTITY_PREFIX, ACCOUNT_PREFIX]) {
        const last = storage.getItem(`${mark}.${appName}`);
        if (!last || last === "anon" || (last === current && !hasSignedOut)) continue;
        const isOwn = !hasSignedOut && last === sessionIdentity();
        for (const draftKey of DraftStore.#keysUnder(`${DRAFT_PREFIX}.${appName}.${last}.`)) {
          const raw = isOwn && storage.getItem(draftKey);
          storage.removeItem(draftKey);
          if (raw) storage.setItem(draftKey.replace(last, current), raw);
        }
      }
      storage.removeItem(`${IDENTITY_PREFIX}.${appName}`);
      storage.setItem(`${ACCOUNT_PREFIX}.${appName}`, current);
      storage.removeItem(signedOutKey);
    } catch {
      // Storage refused partway: the marks stay, and the next form that opens starts over.
    }
  }

  // WKWebView evicts best-effort storage under pressure; asked after a real write, since asking can prompt.
  static #requestPersistence() {
    if (DraftStore.#persistenceRequested) return;
    DraftStore.#persistenceRequested = true;
    try {
      void navigator.storage?.persist?.().catch(() => undefined);
    } catch {
      // Neither webview guarantees the API.
    }
  }

  static #warnOnce(key: string, message: string) {
    if (DraftStore.#warnedKeys.has(key)) return;
    DraftStore.#warnedKeys.add(key);
    Logger.warn(message);
  }

  static #keysUnder(prefix: string): string[] {
    const storage = pageStorage("localStorage");
    if (!storage) return [];
    const keys: string[] = [];
    try {
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (key?.startsWith(prefix)) keys.push(key);
      }
    } catch {
      // Enumeration can throw mid-walk; whatever was collected is still safe to act on.
    }
    return keys;
  }

  static #savedAtOf(storage: Storage, key: string): number | null {
    try {
      const raw = storage.getItem(key);
      if (!raw) return null;
      const time = new Date((JSON.parse(raw) as DraftRecord).savedAt).getTime();
      return Number.isNaN(time) ? null : time;
    } catch {
      return null;
    }
  }

  static async #evictOldest(exceptKey: string): Promise<boolean> {
    const storage = pageStorage("localStorage");
    if (!storage) return false;
    const appPrefix = `${DRAFT_PREFIX}.${getEnv().appName}.`;
    let oldest: { key: string; savedAt: number } | null = null;
    for (const key of DraftStore.#keysUnder(appPrefix)) {
      if (key === exceptKey) continue;
      const savedAt = DraftStore.#savedAtOf(storage, key) ?? 0;
      if (!oldest || savedAt < oldest.savedAt) oldest = { key, savedAt };
    }
    if (!oldest) return false;
    await DraftStore.remove(oldest.key);
    return true;
  }
}
