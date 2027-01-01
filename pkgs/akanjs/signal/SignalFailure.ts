import { AkanError } from "akanjs/base";
import { Err, FailureCode, isGuardRefusal, type LogAttrs, readLogContext } from "akanjs/common";
import type { DatabaseUnavailableErrorCode } from "akanjs/service";
import { OutsideRefusal } from "../common/outsideRefusal";
import { isExceptionLike } from "./exception";

// Anything but an `Exception` is generalized: a stack names server paths and a driver message quotes the statement.
/** @internal */
export class SignalFailure {
  static readonly message = "Internal Server Error";
  /** When the build that serves was made, in milliseconds. */
  static builtAt: number | undefined;
  static #detailed: boolean | null = null;
  static readonly #partlyDone = new WeakSet<object>();
  //? By code, not by class: a server bundle and main.js each carry a copy of `DatabaseUnavailableError`.
  static readonly #storageAway: Record<Exclude<DatabaseUnavailableErrorCode, "databaseConflict">, true> = {
    databaseLocked: true,
    databaseUnreachable: true,
    databaseUnanswered: true,
    databaseUnwritable: true,
  };

  /** On only under `akan start`, a development or test NODE_ENV, or `AKAN_ERROR_DETAIL=1`; off when NODE_ENV is unset. */
  static get detailed(): boolean {
    const nodeEnv = process.env.NODE_ENV;
    SignalFailure.#detailed ??=
      process.env.AKAN_ERROR_DETAIL === "1" ||
      process.env.AKAN_COMMAND_TYPE === "start" ||
      nodeEnv === "development" ||
      nodeEnv === "test";
    return SignalFailure.#detailed;
  }

  static reset() {
    SignalFailure.#detailed = null;
  }

  /** Of a mutation whose handler began: what it wrote before this may be stored, so nothing sends the call again. */
  static notePartlyDone(error: unknown) {
    if (typeof error === "object" && error !== null) SignalFailure.#partlyDone.add(error);
  }

  //? For a page of an earlier build, which takes the newer one rather than press again. Its own client sends every
  //? argument it knows of, so one that is missing whole came after it; a field of one is its person's to fill in.
  static builtAtFor(error: unknown): { builtAt?: number } {
    const { builtAt } = SignalFailure;
    const isGoneCall = AkanError.is(error) && error.code === "routeNotFound";
    const isNewArgument = Err.is(error, "base.error.requiredArgument") && !String(error.data?.name).includes(".");
    return builtAt && (isGoneCall || isNewArgument) ? { builtAt } : {};
  }

  static statusOf(error: unknown): number {
    return isExceptionLike(error)
      ? SignalFailure.#failedStatus(error.statusCode)
      : SignalFailure.generalized(error).statusCode;
  }

  static #failedStatus(statusCode: number): number {
    return statusCode >= 400 && statusCode <= 599 ? statusCode : 500;
  }

  //? Every call that needs a database fails while it is away, and where in the code says nothing about why.
  static logAttrs(error: unknown): LogAttrs {
    if (!(error instanceof Error)) return { type: typeof error };
    return {
      type: error.name !== "Error" ? error.name : error.constructor.name,
      ...(AkanError.is(error) ? { code: error.code } : {}),
      ...(error.stack && !SignalFailure.#isStorageAway(error) ? { stack: error.stack } : {}),
    };
  }

  static #isStorageAway(error: unknown): boolean {
    return AkanError.is(error) && Object.hasOwn(SignalFailure.#storageAway, error.code);
  }

  static generalized(error: unknown): { error: string; statusCode: number; code?: string } {
    const served = OutsideRefusal.served(error);
    if (!AkanError.is(served)) return { error: SignalFailure.message, statusCode: 500 };
    const statusCode = SignalFailure.#failedStatus(served.statusCode);
    return { error: AkanError.reasonOf(statusCode), statusCode, code: served.code };
  }

  //? Named as its HTTP body names it, by the rule use-agentic's `codeOfAnswer` reads that body with before a turn's
  //? stream opens; keep the two in step. Security: a 401/403 takes no key, as a refusal's key names the authorization
  //? structure; a guard's is named by its status alone. A 5xx keeps its body's bounded, prose-free code, which HTTP
  //? already sends and a third-party error's `toJSON()` may have written; MCP still redacts its text.
  static codeOf(error: unknown, status: number | undefined): string {
    if (!status) return AkanError.codeOfStatus(500);
    const byStatus = AkanError.codeOfStatus(status);
    if (isGuardRefusal(error)) return byStatus;
    const wire = SignalFailure.#wireOf(error);
    const kept = FailureCode.isToken(wire.code) ? wire.code : undefined;
    if (status === 401 || status === 403) return kept ?? byStatus;
    return [wire.error, wire.message, wire.code].find(FailureCode.isKey) ?? kept ?? byStatus;
  }

  //? The body HTTP answers with, less the raw message detailed mode puts in a generalized one. Read while a failure is
  //? already being answered: a `toJSON()` that throws, or gives no plain object, names it by its status instead.
  static #wireOf(error: unknown): { error?: unknown; message?: unknown; code?: unknown } {
    if (!isExceptionLike(error)) return AkanError.is(error) ? { code: error.code } : {};
    try {
      const wire: unknown = error.toJSON();
      return typeof wire === "object" && wire !== null && !Array.isArray(wire) ? wire : {};
    } catch {
      return {};
    }
  }

  static body<Extra extends Record<string, unknown> = Record<string, never>>(
    error: unknown,
    extra: Extra = {} as Extra,
  ): Extra & {
    error: string;
    statusCode: number;
    code?: string;
    traceId?: string;
    builtAt?: number;
    timestamp: string;
    stack?: string;
  } {
    const detailed = SignalFailure.detailed;
    const generalized = SignalFailure.generalized(error);
    return {
      ...generalized,
      ...(detailed ? { error: error instanceof Error ? error.message : String(error) } : {}),
      ...SignalFailure.#requestOf(),
      ...SignalFailure.builtAtFor(error),
      ...extra,
      timestamp: new Date().toISOString(),
      ...(detailed && error instanceof Error && error.stack ? { stack: error.stack } : {}),
    };
  }

  static #requestOf(): { traceId?: string } {
    const traceId = readLogContext()?.traceId;
    return traceId ? { traceId } : {};
  }

  static answer(error: unknown, extra: Record<string, unknown> = {}): Response {
    if (!isExceptionLike(error)) return SignalFailure.response(error, extra);
    const status = SignalFailure.statusOf(error);
    const raised = status === error.statusCode ? {} : { statusCode: status };
    const mark = SignalFailure.builtAtFor(error);
    const body = { ...error.toJSON(), ...raised, ...mark, ...extra, timestamp: new Date().toISOString() };
    return new Response(JSON.stringify(body), { status, headers: SignalFailure.headersOf(error, status) });
  }

  static response(error: unknown, extra: Record<string, unknown> = {}): Response {
    const body = SignalFailure.body(error, extra);
    return new Response(JSON.stringify(body), {
      status: body.statusCode,
      headers: SignalFailure.headersOf(error, body.statusCode),
    });
  }

  //? A 429 or a 503 names its wait in `data.seconds`, as `EndpointRateLimit` and `DatabaseUnavailableError` throw it. A
  //? generalized body leaves `data` out, so the header is the only place a caller reads it.
  static headersOf(error: unknown, statusCode: number): Record<string, string> {
    //? Only a storage that went away cuts a handler short: one that throws its own 429 or 503 chose to refuse the call.
    const isCutShort = SignalFailure.#isStorageAway(error) && SignalFailure.#partlyDone.has(error as object);
    const seconds = isCutShort ? null : (error as { data?: { seconds?: unknown } } | null)?.data?.seconds;
    if ((statusCode !== 429 && statusCode !== 503) || typeof seconds !== "number" || !Number.isFinite(seconds))
      return { "Content-Type": "application/json" };
    return { "Content-Type": "application/json", "Retry-After": String(Math.max(1, Math.ceil(seconds))) };
  }
}
