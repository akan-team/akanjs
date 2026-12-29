import "../test/registerDom";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { Err } from "akanjs/common";
import { NativeErrorReport } from "../client/nativeErrorReport";
import { until } from "../test/until";
import { CsrPageErrors } from "./CsrPageErrors";

const holder = globalThis as { __AKAN_NATIVE__?: unknown };
const spies: { mockRestore: () => void }[] = [];

afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
  delete holder.__AKAN_NATIVE__;
});

describe("CsrPageErrors", () => {
  test("a shell's page reports what a page broke with, kept on screen, shown or caught, and no answer of the app", async () => {
    const report = spyOn(NativeErrorReport, "report").mockImplementation(() => undefined);
    spies.push(
      report,
      spyOn(window, "addEventListener").mockImplementation(() => undefined),
      spyOn(console, "error").mockImplementation(() => undefined),
    );
    holder.__AKAN_NATIVE__ = { platform: "android" };
    CsrPageErrors.listen();
    const [kept, shown, caught] = ["kept", "shown", "caught"].map((message) => new TypeError(message));

    CsrPageErrors.shown(new Err("note.error.gone"));
    CsrPageErrors.kept(new Err("base.error.serverUnreachable"));
    CsrPageErrors.kept(kept);
    CsrPageErrors.shown(shown);
    CsrPageErrors.caught(caught);
    await until(() => report.mock.calls.length >= 3, 10_000);
    expect(report.mock.calls).toEqual([
      [kept, "caught", "android"],
      [shown, "caught", "android"],
      [caught, "caught", "android"],
    ]);
  });
});
