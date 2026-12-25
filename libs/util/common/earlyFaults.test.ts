import { describe, expect, test } from "bun:test";

import { FaultText } from "../srvkit/faultText";
import { type EarlyFaults, earlyFaultsScript } from "./earlyFaults";

interface Sent {
  faultList: { kind: string; name: string; message: string; code: string }[];
}

//* Runs the head's script in a page that is only its listeners and its clock.
const openPage = ({ isHidden = false } = {}) => {
  const listeners = new Map<string, (event: unknown) => void>();
  const timers: (() => void)[] = [];
  const sentList: Sent[] = [];
  const self: { __earlyFaults?: EarlyFaults } = {};
  const send = async (_path: string, { body }: { body: string }) => sentList.push(JSON.parse(body) as Sent);
  const globals = {
    self,
    addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
    setTimeout: (run: () => void) => timers.push(run),
    document: { visibilityState: isHidden ? "hidden" : "visible" },
    fetch: send,
    performance: { timeOrigin: Date.UTC(2026, 11, 25) },
  };
  new Function(...Object.keys(globals), earlyFaultsScript("/report"))(...Object.values(globals));
  return {
    self,
    sentList,
    tell: (type: string, event: unknown = {}) => listeners.get(type)?.(event),
    wait: () => {
      for (const run of timers.splice(0)) run();
    },
  };
};

describe("the head's own fault script", () => {
  test("holds nothing React would escape, so the browser runs it as it is written", () => {
    expect(earlyFaultsScript("/api/x")).not.toMatch(/["'<>&]/);
  });

  test("a page whose bundle never came speaks once, with the first error that says where", () => {
    const page = openPage();
    page.tell("error", { target: { src: "/_akan/client/a.js" } });
    page.tell("error", { error: new TypeError("a.b is not a function") });
    page.tell("load");
    page.wait();
    expect(page.sentList).toHaveLength(1);
    expect(page.sentList[0]?.faultList[0]).toMatchObject({ kind: "stalled", name: "TypeError" });
    expect(page.sentList[0]?.faultList[0]?.message).toBe("a.b is not a function");
  });

  test("a file that did not come is named as that, in words the server keeps", () => {
    const page = openPage();
    page.tell("error", { target: { href: "/_akan/client/a.js" } });
    page.tell("load");
    page.wait();
    const [fault] = page.sentList[0]?.faultList ?? [];
    expect(fault).toMatchObject({ name: "", message: "Failed to load file", code: "" });
    expect(FaultText.messageOf(fault?.message)).toBe("Failed to load file");
  });

  test("a page whose watch took over, or that nobody looks at, says nothing here", () => {
    const taken = openPage();
    taken.tell("load");
    if (taken.self.__earlyFaults) taken.self.__earlyFaults.isTaken = true;
    taken.wait();
    const hidden = openPage({ isHidden: true });
    hidden.tell("load");
    hidden.wait();
    expect([...taken.sentList, ...hidden.sentList]).toEqual([]);
  });
});
