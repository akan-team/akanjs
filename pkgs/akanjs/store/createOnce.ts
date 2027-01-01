import { askingToken } from "../client/sessionIdentity";
import { randomUuid } from "../common/randomUuid";

type Send<T> = (...named: [policy?: { idempotencyKey: string }]) => Promise<T>;

//? By the form's own object, which every edit replaces.
const keys = new WeakMap<object, string>();

/** A form saved again as it was is the save whose answer was lost, so the server makes one record of them. */
export const createOnce = async <T>(form: object, send: Send<T>): Promise<T> => {
  //? No server keeps the answer of a signed-out call: its repeat would be refused, with no record to go on to.
  if (!askingToken()) return await send();
  const idempotencyKey = keys.get(form) ?? randomUuid();
  keys.set(form, idempotencyKey);
  const answer = await send({ idempotencyKey });
  keys.delete(form);
  return answer;
};
