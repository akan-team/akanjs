import "../../test/registerDom";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { RouteCacheVisitor } from "../../server/shared/routeCacheVisitor";
import { until } from "../../test/until";
import { l, mount, setTestEnv } from "../testHelpers.fixture";

let ClientBridge: typeof import("./Client").ClientBridge;
const written = new Map<string, string>();
const cookies = () => [...written.values()].join("; ");

beforeAll(async () => {
  setTestEnv("visitorcookies");
  //? happy-dom drops the Secure cookies a browser keeps.
  Object.defineProperty(document, "cookie", {
    configurable: true,
    get: cookies,
    set: (line: string) => {
      const [pair = ""] = line.split(";", 1);
      written.set(pair.slice(0, pair.indexOf("=")), pair);
    },
  });
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), fetch: {} } as never);
  ({ ClientBridge } = await import("./Client"));
});

afterAll(() => void Reflect.deleteProperty(document, "cookie"));

//? happy-dom's own `Request` drops a Cookie header, as a page's does.
const asking = (cookie: string) => ({ headers: new Map([["cookie", cookie]]) }) as unknown as Request;

describe("a visitor who has only read a page", () => {
  test("stays anonymous to the page cache with the cookies that page wrote", async () => {
    const { unmount } = mount(<ClientBridge lang="en" theme="system" wsConnect={false} />);
    await until(() => written.has("path"));
    unmount();
    expect([cookies(), RouteCacheVisitor.isAnonymous(asking(cookies()))]).toEqual([cookies(), true]);
    expect(RouteCacheVisitor.isAnonymous(asking(`${cookies()}; session=1`))).toBe(false);
  });
});
