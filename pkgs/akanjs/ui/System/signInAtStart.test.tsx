import "../../test/registerDom";
import { beforeAll, expect, test } from "bun:test";
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { setTestEnv } from "../testHelpers.fixture";

let ClientBridge: typeof import("./Client").ClientBridge;
let client: typeof import("akanjs/client");
let people: typeof import("../../common/signedInPeople");

const tokenOf = (id: string) => {
  const claims = { appName: "signinatstart", environment: "testing", exp: Date.now() / 1000 + 3_600, self: { id } };
  return `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
};

beforeAll(async () => {
  setTestEnv("signinatstart");
  process.env.AKAN_PUBLIC_RENDER_ENV = "ssr";
  const jar = new Map<string, string>();
  Object.defineProperty(document, "cookie", {
    configurable: true,
    get: () => [...jar].map(([name, value]) => `${name}=${value}`).join("; "),
    set: (line: string) => {
      const [pair = "", ...attributes] = line.split(";").map((part) => part.trim());
      const at = pair.indexOf("=");
      if (attributes.some((part) => /^expires=Thu, 01 Jan 1970|^max-age=0/i.test(part))) jar.delete(pair.slice(0, at));
      else jar.set(pair.slice(0, at), pair.slice(at + 1));
    },
  });
  client = await import("akanjs/client");
  people = await import("../../common/signedInPeople");
  ({ ClientBridge } = await import("./Client"));
  await import("../../client/tabAccount");
  const { registerClientRuntime } = await import("../../client/clientRuntime");
  const instance = { jwt: null as string | null, connectOnUse: () => undefined };
  const setJwt = (token: string | null) => {
    instance.jwt = token || null;
  };
  registerClientRuntime({ fetch: { instance, setJwt } });
});

test("a page that signs its visitor in as it starts is not drawn once more, as if another tab had", async () => {
  client.setCookie(client.authTokenKey(), tokenOf("ann"));
  globalThis.__AKAN_DRAWN_FOR__ = people.signedInPeople(tokenOf("ann")) ?? undefined;
  const heard: boolean[] = [];
  window.addEventListener("akan:auth", ({ detail }) => heard.push(detail.fromTab));
  let draws = 0;
  const still = { push: () => undefined, replace: () => undefined, back: () => undefined, canGoBack: () => false };
  const refresh = () => void (draws += 1);
  client.router.init({ type: "ssr", side: "client", lang: "en", router: { ...still, refresh } });
  const SignInLink = () => {
    useEffect(() => client.setAuth({ jwt: tokenOf("bob") }), []);
    return <main>the page</main>;
  };
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <>
        <SignInLink />
        <ClientBridge lang="en" theme="system" wsConnect={false} />
      </>,
    );
  });
  await act(async () => await Bun.sleep(50));
  expect(client.getAccount<{ self?: { id: string } }>().self?.id).toBe("bob");
  expect({ draws, isFromTab: heard.includes(true) }).toEqual({ draws: 0, isFromTab: false });
  await act(async () => root.unmount());
});
