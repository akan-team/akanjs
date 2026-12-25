import { beforeAll, expect, mock, test } from "bun:test";
import { Err } from "akanjs/common";
import { configureTestEnv } from "akanjs/test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const l = Object.assign((key: string) => key, {
  _: (key: string) => key,
  trans: ({ en }: { en: string }) => en,
});
const none = () => undefined;
const written: Record<string, unknown>[] = [];
type Effect = () => void | (() => void);
let effects: Effect[] = [];
const chain: unknown = new Proxy(none, { get: () => chain, apply: () => chain });
const state: Record<string, unknown> = { adminForm: { accountId: "", password: "" } };
const st = {
  use: new Proxy({}, { get: (_, key: string) => () => state[key] ?? "" }),
  do: new Proxy({}, { get: (_, action: string) => (value: unknown) => void written.push({ [action]: value }) }),
  tool: () => chain,
};

let Sign: typeof import("../lib/_sign/Sign.Zone");
let Auth: typeof import("../lib/admin/Admin.Util").Auth;

configureTestEnv();
beforeAll(async () => {
  const usePage = () => ({ l, lang: "en", path: "/" });
  const React = await import("react");
  mock.module("react", () => ({ ...React, useEffect: (effect: Effect) => void effects.push(effect) }));
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage, msg: {}, fetch: {} } as never);
  mock.module("@libs/shared/client", () => ({ usePage, cnst: {}, fetch: {}, msg: {}, st, Err }));
  mock.module("@libs/util/client", () => ({ usePage, cnst: {}, fetch: {}, msg: {}, st, Err }));
  const signStep = await import("./SignStep");
  mock.module("@libs/shared/ui", () => ({ Auth: {}, SsoMainButton: none, SsoSubButton: none, ...signStep }));
  Sign = await import("../lib/_sign/Sign.Zone");
  ({ Auth } = await import("../lib/admin/Admin.Util"));
});

const formOf = (node: ReactNode) => {
  const html = renderToStaticMarkup(node);
  const form = /<form[^>]*>[\s\S]*<\/form>/.exec(html)?.[0] ?? "";
  const attrsOf = (tag: string) =>
    Object.fromEntries([...tag.matchAll(/\s([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v]));
  return {
    html,
    form: attrsOf(/<form[^>]*>/.exec(form)?.[0] ?? ""),
    fields: [...form.matchAll(/<input[^>]*>/g)].map(([tag]) => attrsOf(tag)),
    submits: [...form.matchAll(/<button[^>]*type="submit"/g)].length,
  };
};

test("a password manager finds one form with a user name and the current password", () => {
  for (const [node, autoComplete] of [
    [<Sign.SignInPassword key="member" redirect="/" />, "username webauthn"],
    [<Auth key="admin" password />, "username"],
  ] as const) {
    const { form, fields, submits } = formOf(node);
    //? A form whose action is a function renders a `javascript:` address, which sends nothing before the page runs.
    expect(form.method === "post" || form.action?.startsWith("javascript:")).toBe(true);
    expect(fields.map((field) => [field.name, field.autoComplete, field.type ?? "text"])).toEqual([
      ["username", autoComplete, "text"],
      ["password", "current-password", "password"],
    ]);
    expect(submits).toBe(1);
  }
});

test("the member's fields have names to be read by, not a placeholder alone", () => {
  const { fields } = formOf(<Sign.SignInPassword redirect="/" />);
  expect(fields.map((field) => field["aria-label"])).toEqual(["user.accountIdPlaceholder", "user.passwordPlaceholder"]);
});

test("the reset form takes the user name and is sent by Enter", () => {
  const { fields, submits } = formOf(<Sign.ForgotPassword />);
  expect(fields.map(({ autoComplete }) => autoComplete)).toEqual(["username"]);
  expect(submits).toBe(1);
});

test("the bar stands only between two links", () => {
  const barsIn = (node: ReactNode) => formOf(node).html.match(/>\|</g)?.length ?? 0;
  expect(barsIn(<Sign.SignInPassword redirect="/" />)).toBe(1);
  expect(barsIn(<Sign.SignInPassword redirect="/" forgotPasswordHref={null} />)).toBe(0);
  expect(barsIn(<Sign.SignInPassword redirect="/" signupHref={null} />)).toBe(0);
});

test("the password typed does not outlive the form, and the address does, for the sign-up it leads to", () => {
  effects = [];
  renderToStaticMarkup(<Sign.SignInPassword redirect="/" forgotPasswordHref={null} signupHref={null} />);
  const leave = effects.map((effect) => effect());
  written.length = 0;
  for (const undo of leave) undo?.();
  expect(written).toEqual([{ setPassword: "" }]);
});
