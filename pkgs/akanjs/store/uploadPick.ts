import { Err, hasErrKey, isUnreachable } from "akanjs/common";
import type { ProtoFile } from "akanjs/constant";
import { actionErrorKey } from "./actionErrorKey";

//* Half of the six connections a browser opens to a server over HTTP/1.1.
const callsAtOnce = 3;
const namesShown = 3;

type Files = FileList | File[];

interface PickSending {
  send: (files: Files) => Promise<ProtoFile[]>;
  /** False once the form was left, emptied or given to another person. */
  isWanted: () => boolean;
}

interface SentPick {
  files: ProtoFile[];
  failure?: unknown;
}

//? What is wrong with one file is not with the next. A lost line, a spent budget or an ended session stops them all,
//? and on a silent line each would wait a minute of its own to find out.
const isOfThatFile = (error: unknown) => {
  if (!hasErrKey(error, []) || isUnreachable(error)) return false;
  const { statusCode = 500 } = error as { statusCode?: number };
  return statusCode >= 400 && statusCode < 500 && statusCode !== 401 && statusCode !== 403;
};

//? The framework's own refusals speak of the request, such as a 413, and name no file.
const namesItsFile = (error: unknown) => isOfThatFile(error) && !actionErrorKey(error).startsWith("base.error.");

const leftOut = (calls: Files[], answers: (ProtoFile[] | undefined)[]) => {
  const names = calls.flatMap((call, idx) => (answers[idx] ? [] : Array.from(call, ({ name }) => name)));
  return new Err("base.error.filesLeftOut", {
    arrived: answers.filter(Boolean).length,
    total: calls.length,
    names: names.length > namesShown ? `${names.slice(0, namesShown).join(", ")}, …` : names.join(", "),
  });
};

/** Sends each of `calls` by itself and answers with what arrived, in their order, beside why the rest did not. */
export const sendPick = async (calls: Files[], { send, isWanted }: PickSending): Promise<SentPick> => {
  const answers: (ProtoFile[] | undefined)[] = calls.map(() => undefined);
  const failures: unknown[] = [];
  let next = 0;
  let isStopped = false;
  const sendNext = async () => {
    while (next < calls.length && !isStopped && isWanted()) {
      const idx = next;
      next += 1;
      try {
        answers[idx] = await send(calls[idx]);
      } catch (error) {
        failures.push(error);
        if (!isOfThatFile(error)) isStopped = true;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(callsAtOnce, calls.length) }, sendNext));
  const files = answers.flatMap((answer) => answer ?? []);
  if (!failures.length) return { files };
  const [failure] = failures;
  const missing = answers.filter((answer) => !answer).length;
  const isTold = missing === calls.length || (missing === 1 && namesItsFile(failure)) || !isWanted();
  return { files, failure: isTold ? failure : leftOut(calls, answers) };
};
