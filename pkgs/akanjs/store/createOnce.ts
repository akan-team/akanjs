import { Backoff, sleep } from "akanjs/common";
import { askingToken, isOfFormerPerson } from "../client/sessionIdentity";
import { randomUuid } from "../common/randomUuid";
import { PageCall } from "../fetch/client/pageCall";
import { actionErrorKey } from "./actionErrorKey";

type Send<T> = (...named: [policy?: { idempotencyKey: string }]) => Promise<T>;
interface Save {
  idempotencyKey: string;
  asker: string;
  running?: Promise<unknown>;
}

//? By the form's own object, which every edit replaces.
const saves = new WeakMap<object, Save>();
//? Longer than the 30 seconds for which a server holds the key of a process that died with the save.
const waitAtMostMs = 60_000;

/** The first save goes on without its page, where the line dropped or the browser sent it again by itself. */
const answerOf = async <T>({ idempotencyKey, asker }: Save, send: Send<T>): Promise<T> => {
  const until = Date.now() + waitAtMostMs;
  for (let attempt = 1; ; attempt++) {
    try {
      return await send({ idempotencyKey });
    } catch (error) {
      if (actionErrorKey(error) !== "base.error.idempotencyInFlight" || Date.now() >= until) throw error;
      await sleep(Backoff.delay(attempt, { min: 500, max: 4_000 }));
      if (isOfFormerPerson(asker)) throw error;
    }
  }
};

/** For the form that the draft of a closed page brought back as it was when it was saved under the key. */
export const resumeSave = (form: object, idempotencyKey: string) => {
  const asker = askingToken();
  if (asker) saves.set(form, { idempotencyKey, asker });
};

/**
 * A form saved again as it was is the save whose answer was lost, so the server makes one record of them. `base` is
 * where that server's API begins, and `begun` the key under which another tab has begun to save this very form.
 */
export const createOnce = async <T>(
  form: object,
  send: Send<T>,
  { base, begun, onBegin }: { base: string; begun?: () => string | undefined; onBegin?: (key: string) => void },
): Promise<T> => {
  const asker = askingToken();
  //? No server keeps the answer of a signed-out call: its repeat would be refused, with no record to go on to.
  if (!asker || !PageCall.takesAnyHeader(base)) return await send();
  const kept = saves.get(form);
  const save = kept && !isOfFormerPerson(kept.asker) ? kept : { idempotencyKey: begun?.() ?? randomUuid(), asker };
  saves.set(form, save);
  if (!save.running) onBegin?.(save.idempotencyKey);
  save.running ??= answerOf(save, send).finally(() => {
    save.running = undefined;
  });
  const answer = (await save.running) as T;
  if (saves.get(form) === save) saves.delete(form);
  return answer;
};
