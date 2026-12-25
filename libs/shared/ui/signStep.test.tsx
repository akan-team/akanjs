import { beforeAll, expect, mock, test } from "bun:test";
import type { SignStep } from "@libs/shared/common";
import { configureTestEnv } from "akanjs/test";
import { renderToStaticMarkup } from "react-dom/server";

const effects: (() => unknown)[] = [];
const l = Object.assign((key: string) => key, { _: (key: string) => key });
const st = { use: { signProblem: () => null, signBusy: () => null }, do: { setSignProblem: () => undefined } };

configureTestEnv();
beforeAll(async () => {
  const react = { ...(await import("react")) };
  mock.module("react", () => ({ ...react, useEffect: (run: () => unknown) => void effects.push(run) }));
  mock.module("@libs/shared/client", () => ({ usePage: () => ({ l }), st }));
});

test("a note holds back the toast of the steps it names, as long as it stands", async () => {
  const { SignProblemNotes } = await import("@libs/shared/webkit");
  const { SignProblemNote } = await import("./SignStep");
  const heldBack = () =>
    (["accountId", "emailCode", "resendCode"] satisfies SignStep[]).filter((step) => SignProblemNotes.isShown(step));
  const mount = (steps: SignStep[]) => {
    effects.length = 0;
    renderToStaticMarkup(<SignProblemNote steps={steps} />);
    const leaves = effects.map((run) => run()).filter((leave) => typeof leave === "function");
    return () => {
      for (const leave of leaves) leave();
    };
  };
  expect(heldBack()).toEqual([]);
  const leaveCode = mount(["emailCode", "resendCode"]);
  expect(heldBack()).toEqual(["emailCode", "resendCode"]);
  const leaveSecond = mount(["emailCode"]);
  leaveCode();
  expect(heldBack()).toEqual(["emailCode"]);
  leaveSecond();
  expect(heldBack()).toEqual([]);
});
