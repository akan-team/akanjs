import { ServerClock } from "@libs/shared/common";
import { getEnv } from "akanjs/base";
import { serverKeyOf, storage } from "akanjs/client";
import { decodeJwtPayload } from "akanjs/common";

interface ServerTime {
  key: string;
  clock: ServerClock;
  loading: Promise<void> | null;
}

export class SessionClock {
  //? A native shell's storage answers over its bridge; the first expiry check does not wait on it longer than this.
  static readonly #loadWaitMs = 1000;
  //? A team's own server keeps its own time, so each server the app switches between is measured by itself.
  static readonly #times = new Map<string, ServerTime>();

  //? A token found at page load says when the server signed it, not how long ago, so the measurement outlives the page.
  static ready(origin?: string | null) {
    const time = SessionClock.#timeOf(origin);
    time.loading ??= Promise.race([
      SessionClock.#load(time),
      new Promise<void>((resolve) => setTimeout(resolve, SessionClock.#loadWaitMs)),
    ]);
    return time.loading;
  }

  static measure(jwt: string, askedAt: number, origin?: string | null) {
    try {
      const { iat } = decodeJwtPayload<{ iat?: number }>(jwt);
      if (!iat) return;
      const time = SessionClock.#timeOf(origin);
      time.clock.measure(iat, askedAt);
      void SessionClock.#keep(time);
    } catch {
      // A token that cannot be read measures nothing.
    }
  }

  static isDoubted(issuedAt?: number) {
    return !!issuedAt && SessionClock.#timeOf().clock.doubts(issuedAt, Date.now());
  }

  static concede(issuedAt?: number) {
    if (issuedAt) SessionClock.#timeOf().clock.concede(issuedAt, Date.now());
  }

  static expiresAt(expiresAt: number, issuedAt?: number, origin?: string | null) {
    return SessionClock.#timeOf(origin).clock.expiresAt(expiresAt, issuedAt);
  }

  static isLive(expiresAt: number, issuedAt?: number, origin?: string | null) {
    return SessionClock.expiresAt(expiresAt, issuedAt, origin) > Date.now();
  }

  static reset() {
    SessionClock.#times.clear();
  }

  static #timeOf(origin?: string | null) {
    const key = serverKeyOf(`serverClockAheadMs:${getEnv().appName}`, origin);
    const known = SessionClock.#times.get(key);
    if (known) return known;
    const time: ServerTime = { key, clock: new ServerClock(), loading: null };
    SessionClock.#times.set(key, time);
    return time;
  }

  static async #load(time: ServerTime) {
    try {
      const kept = await storage.getItem(time.key);
      const aheadMs = kept ? Number(kept) : Number.NaN;
      if (Number.isFinite(aheadMs) && time.clock.aheadMs === null) time.clock = new ServerClock(aheadMs);
    } catch {
      // Storage a browser refuses leaves the device clock trusted until a refresh measures it.
    }
  }

  static async #keep({ key, clock }: ServerTime) {
    try {
      await storage.setItem(key, String(clock.aheadMs));
    } catch {
      // Same refusal: the measurement then lasts as long as the page.
    }
  }
}
