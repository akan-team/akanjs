import "../test/registerDom";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { markTold } from "../common/answeredFailure";
import { ClientRuntimeError } from "./clientRuntimeError";
import { tellUnansweredScript } from "./goneChunk";

const origin = "http://localhost";
(window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(`${origin}/`);
const lostOf = (url: string) => new TypeError(`Failed to fetch dynamically imported module: ${url}`);
const own = `${origin}/_akan/client/chunks/say.js`;

let answer: () => Promise<Response>;
let probes = 0;
let told = 0;
const spies: { mockRestore: () => void }[] = [];
beforeEach(() => {
  [probes, told] = [0, 0];
  answer = () => Promise.reject(new TypeError("Failed to fetch"));
  spies.push(
    spyOn(globalThis, "fetch").mockImplementation((() => {
      probes++;
      return answer();
    }) as never),
  );
});
afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

const eventOf = (reason: unknown) =>
  Object.assign(new Event("unhandledrejection", { cancelable: true }), { reason }) as unknown as PromiseRejectionEvent;
const tellOf = async (event: PromiseRejectionEvent) => {
  await tellUnansweredScript(event, () => void told++);
  return [told, probes];
};

describe("tellUnansweredScript", () => {
  test("tells of a script of this app that nobody answers for, as each browser and the late files word it", async () => {
    expect(await tellOf(eventOf(lostOf(own)))).toEqual([1, 1]);
    const firefox = new TypeError(`error loading dynamically imported module: ${own}`);
    expect(await tellOf(eventOf(firefox))).toEqual([2, 2]);
    const late = new ClientRuntimeError("scriptNotLoaded", lostOf(own).message);
    expect(await tellOf(eventOf(late))).toEqual([3, 3]);
  });

  test("asks for nothing while the browser itself knows that the line is down", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
    try {
      expect(await tellOf(eventOf(lostOf(own)))).toEqual([1, 0]);
    } finally {
      Reflect.deleteProperty(navigator, "onLine");
    }
  });

  test("a proxy's word for a server that is down is no answer, and any other status is one", async () => {
    const said: number[] = [];
    for (const status of [502, 503, 504, 200, 404, 500]) {
      answer = async () => new Response(null, { status });
      const before = told;
      await tellOf(eventOf(lostOf(own)));
      if (told > before) said.push(status);
    }
    expect(said).toEqual([502, 503, 504]);
  });

  test("asks nobody about another site's script or a bug of the app", async () => {
    expect(await tellOf(eventOf(lostOf("https://maps.test/_akan/client/chunks/map.js")))).toEqual([0, 0]);
    expect(await tellOf(eventOf(lostOf(`${origin}/widgets/map.js`)))).toEqual([0, 0]);
    expect(await tellOf(eventOf(new TypeError("rows is undefined")))).toEqual([0, 0]);
    expect(await tellOf(eventOf("text"))).toEqual([0, 0]);
  });

  test("says nothing where the action said it, a listener of the app took it, or the page was left", async () => {
    const said = lostOf(own);
    markTold(said);
    expect(await tellOf(eventOf(said))).toEqual([0, 0]);

    const taken = eventOf(lostOf(own));
    const telling = tellOf(taken);
    taken.preventDefault();
    expect(await telling).toEqual([0, 1]);

    const leaving = tellOf(eventOf(lostOf(own)));
    window.dispatchEvent(new Event("pagehide"));
    expect(await leaving).toEqual([0, 2]);
  });
});
