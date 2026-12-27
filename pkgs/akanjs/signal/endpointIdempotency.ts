import { Backoff, bearerTokenOf, CookieJar, readSessionToken } from "akanjs/common";
import { Err, type ErrPayload } from "akanjs/dictionary";
import { type CacheAdaptor, CacheAdaptorRole, EndpointCacheKeys } from "akanjs/service";
import dayjs from "dayjs";
import { ByteStreamAnswer } from "./byteStreamAnswer";
import { isExceptionLike } from "./exception";
import { ModelUpdate } from "./modelUpdate";
import type { SignalContext } from "./signalContext";
import { SignalFailure } from "./SignalFailure";

interface AccountClaims {
  id?: unknown;
  sub?: unknown;
  sid?: unknown;
  self?: { id?: unknown } | null;
  me?: { id?: unknown } | null;
  machine?: { kind?: unknown; id?: unknown } | null;
}

type KeptAnswer = { answer: unknown } | { failure: ErrPayload } | { done: true };

//* A mutation sent again under the same `Idempotency-Key` — a retry after a lost answer, an outbox draining twice —
//* runs once: a repeat answers the first run's response, and 409 while that run is still going. It runs after the
//* guards and is keyed to the caller and the call's arguments, so one caller's key never hands another its answer.
//* What it keeps is that answer as it went out — resolved, masked and serialized — never the handler's result, so no
//* hidden or secret field reaches the cache and a repeat is the first response byte for byte.
export class EndpointIdempotency {
  static readonly header = "idempotency-key";
  static readonly keepMs = 24 * 60 * 60_000;
  static readonly keepAgain = { min: 1_000, max: 5_000, jitter: 0 };
  static readonly #keepAgainForMs = 10 * 60_000;
  static readonly #maxKeyLength = 256;
  static readonly #leaseMs = 30_000;
  static readonly #topic = "idempotency";
  static readonly #randomUuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;

  //? An MCP call's headers are its JSON-RPC envelope's, and its context answers a value where this replays a Response.
  static applies(context: SignalContext): boolean {
    return context.endpointInfo.type === "mutation" && context.transport === "http" && context.origin === "http";
  }

  /** A Response when the call is kept or replayed; otherwise the handler's own result, which the caller answers. */
  static async through(
    context: SignalContext,
    run: () => Promise<unknown>,
    answer: (result: unknown) => Promise<unknown>,
  ) {
    if (!EndpointIdempotency.applies(context)) return await run();
    const { req } = context.getHttpContext();
    const idempotencyKey = req.headers.get(EndpointIdempotency.header)?.trim();
    if (idempotencyKey) ByteStreamAnswer.refuseIdempotencyKey(context);
    if (!idempotencyKey) return await run();
    if (idempotencyKey.length > EndpointIdempotency.#maxKeyLength)
      throw new Err.BadRequest("base.error.invalidArgument", {
        name: "Idempotency-Key",
        expected: `at most ${EndpointIdempotency.#maxKeyLength} characters`,
      });
    //? Signed-out callers share no identity to key on. Only a random UUID is one visitor's own, where `order-1` may be
    //? another's too, and what is kept under it is that the call was done: its answer would go to whoever holds the key.
    const caller = EndpointIdempotency.#callerOf(context, req);
    if (!caller && !EndpointIdempotency.#randomUuid.test(idempotencyKey)) return await run();
    const cache = context.getAdaptor(CacheAdaptorRole) as unknown as CacheAdaptor;
    const args = EndpointIdempotency.#digest(EndpointCacheKeys.textOf(ModelUpdate.sentArgsOf(context)));
    const key = `${context.key}:${caller ?? "guest"}:${args}:${idempotencyKey}`;
    const owner = `running:${Bun.randomUUIDv7()}`;
    let claimed: boolean;
    try {
      claimed = await cache.acquireLease(EndpointIdempotency.#topic, key, owner, EndpointIdempotency.#leaseMs);
    } catch (error) {
      context.adaptor.logger.warn(`Idempotency claim failed for ${context.key}, running without it: ${String(error)}`);
      return await run();
    }
    if (!claimed) return await EndpointIdempotency.#replay(context, cache, key);
    return await EndpointIdempotency.#runHolding(context, cache, key, owner, { run, answer, isNamed: !!caller });
  }

  //? An unreadable entry answers 409 rather than running: the key is known to be taken, and the client retries a 409.
  static async #replay(context: SignalContext, cache: CacheAdaptor, key: string) {
    let stored: unknown;
    try {
      stored = await cache.get<string>(EndpointIdempotency.#topic, key);
    } catch (error) {
      context.adaptor.logger.warn(`Idempotency read failed for ${context.key}: ${String(error)}`);
    }
    const kept = EndpointIdempotency.#decode(stored);
    if (!kept) throw new Err.Conflict("base.error.idempotencyInFlight");
    if ("done" in kept) throw new Err.Conflict("base.error.alreadyDone");
    if ("failure" in kept) throw Err.fromJSON(kept.failure);
    return context.getHttpContext().res.json(kept.answer);
  }

  static async #release(cache: CacheAdaptor, key: string, owner: string) {
    try {
      await cache.releaseLease(EndpointIdempotency.#topic, key, owner);
    } catch {
      //? Unreleased, the lease lapses on its own within one lease.
    }
  }

  //? Renewed while the handler runs, however long that is; one whose process died frees the key a lease later.
  static async #runHolding(
    context: SignalContext,
    cache: CacheAdaptor,
    key: string,
    owner: string,
    {
      run,
      answer,
      isNamed,
    }: { run: () => Promise<unknown>; answer: (result: unknown) => Promise<unknown>; isNamed: boolean },
  ) {
    const keep = async (kept: KeptAnswer) => {
      await EndpointIdempotency.#keep(context, cache, key, owner, isNamed ? kept : { done: true });
    };
    const renew = async () => {
      try {
        await cache.renewLease(EndpointIdempotency.#topic, key, owner, EndpointIdempotency.#leaseMs);
      } catch (error) {
        context.adaptor.logger.warn(`Idempotency lease of ${context.key} was not renewed: ${String(error)}`);
      }
    };
    const renewal = setInterval(() => void renew(), EndpointIdempotency.#leaseMs / 3);
    let result: unknown;
    try {
      result = await run();
    } catch (error) {
      clearInterval(renewal);
      await EndpointIdempotency.#release(cache, key, owner);
      throw error;
    }
    //? A Response carries headers no stored body replays — a session's Set-Cookie among them — so a repeat runs again.
    if (result instanceof Response) {
      clearInterval(renewal);
      await EndpointIdempotency.#release(cache, key, owner);
      return result;
    }
    let wire: unknown;
    try {
      wire = await answer(result);
    } catch (error) {
      clearInterval(renewal);
      //? The handler ran and its writes stand, so a repeat answers this failure instead of running them again.
      await keep({ failure: EndpointIdempotency.#failureOf(error) });
      throw error;
    }
    clearInterval(renewal);
    await keep({ answer: wire ?? null });
    return context.getHttpContext().res.json(wire);
  }

  static async #keep(context: SignalContext, cache: CacheAdaptor, key: string, owner: string, kept: KeptAnswer) {
    const text = JSON.stringify(kept);
    const expireAt = dayjs().add(EndpointIdempotency.keepMs, "millisecond");
    const store = async () => await cache.set(EndpointIdempotency.#topic, key, text, { expireAt });
    try {
      await store();
    } catch (error) {
      context.adaptor.logger.warn(`Idempotency write failed for ${context.key}, tried again: ${String(error)}`);
      void EndpointIdempotency.#keepLater(cache, key, owner, store);
    }
  }

  //? The handler ran, so its key is not let go while the cache is away: a repeat would run it a second time.
  static async #keepLater(cache: CacheAdaptor, key: string, owner: string, store: () => Promise<unknown>) {
    const endsAt = performance.now() + EndpointIdempotency.#keepAgainForMs;
    const lease = [EndpointIdempotency.#topic, key, owner, EndpointIdempotency.#leaseMs] as const;
    for (let attempt = 1; performance.now() < endsAt; attempt++) {
      const waitMs = Backoff.delay(attempt, EndpointIdempotency.keepAgain);
      await new Promise((resolve) => setTimeout(resolve, waitMs).unref());
      try {
        if ((await cache.renewLease(...lease)) || (await cache.acquireLease(...lease))) await store();
        return;
      } catch {
        //? Still away, which `#keep` has logged.
      }
    }
    await EndpointIdempotency.#release(cache, key, owner);
  }

  //? As the caller read it: a domain error with its key and data, anything else generalized as SignalFailure does.
  static #failureOf(error: unknown): ErrPayload {
    return isExceptionLike(error) ? (error.toJSON() as ErrPayload) : SignalFailure.generalized(error);
  }

  static #callerOf(context: SignalContext, req: Request) {
    const principal = EndpointIdempotency.#principalOf(context.get("account"));
    if (principal) return EndpointIdempotency.#digest(`account:${principal}`);
    const header = req.headers.get("authorization");
    const cookie = header === null ? readSessionToken(CookieJar.parse(req.headers.get("cookie"))).token : undefined;
    //? As the account layer reads it: a header wins over the cookie whatever it holds, and only a bearer token counts.
    const credential = bearerTokenOf(header ?? (cookie ? `Bearer ${cookie}` : null));
    return credential ? EndpointIdempotency.#digest(`credential:${credential}`) : null;
  }

  //? Who the token names, not the token: a refreshed or re-issued one still finds the caller's keys.
  static #principalOf(account: unknown) {
    if (!account || typeof account !== "object") return null;
    const { id, sub, sid, self, me, machine } = account as AccountClaims;
    const machineId =
      typeof machine?.kind === "string" && typeof machine.id === "string" ? `${machine.kind}:${machine.id}` : null;
    const claims = Object.entries({ id, self: self?.id, me: me?.id, sub, machine: machineId }).filter(
      (claim): claim is [string, string] => typeof claim[1] === "string" && claim[1] !== "",
    );
    if (claims.length) return claims.map(([name, value]) => `${name}=${value}`).join("&");
    return typeof sid === "string" && sid ? `sid=${sid}` : null;
  }

  static #digest(text: string) {
    return new Bun.CryptoHasher("sha256").update(text).digest("hex").slice(0, 32);
  }

  static #decode(stored: unknown): KeptAnswer | null {
    if (typeof stored !== "string" || !stored.startsWith("{")) return null;
    let kept: { answer?: unknown; failure?: ErrPayload; done?: boolean };
    try {
      kept = JSON.parse(stored) as typeof kept;
    } catch {
      return null;
    }
    if (kept.done) return { done: true };
    if ("answer" in kept) return { answer: kept.answer };
    return typeof kept.failure?.error === "string" ? { failure: kept.failure } : null;
  }
}
