import { afterEach, describe, expect, test } from "bun:test";
import { enclosedCallContract } from "../common/enclosedCall";
import { BootReads } from "../fetch/client/bootReads";
import { OtherOriginPage } from "../fetch/client/otherOriginPage.fixture";
import { PageCall } from "../fetch/client/pageCall";
import { until } from "../test/until";

const shell = globalThis as { __AKAN_NATIVE__?: unknown };
let entries = 0;
const appended: Record<string, unknown>[] = [];

/** Runs the page's first script anew, as a start of the app does. */
const start = async (server: string) => {
  appended.length = 0;
  shell.__AKAN_NATIVE__ = { env: { PUBLIC_AKAN_SERVER_URL: server } };
  const document = {
    createElement: (tag: string) => ({ tag }),
    head: { append: (element: Record<string, unknown>) => void appended.push(element) },
  };
  Object.defineProperty(globalThis, "document", { value: document, configurable: true });
  entries += 1;
  await import(`./bootReadsEntry.ts?start=${entries}`);
};

afterEach(() => {
  BootReads.forget(BootReads.storageKeyOf(process.env.AKAN_PUBLIC_APP_NAME ?? ""));
  Reflect.deleteProperty(globalThis, "document");
  delete shell.__AKAN_NATIVE__;
});

describe("the first script of a built page", () => {
  const headers = {
    "access-control-allow-origin": "app://localhost",
    "access-control-expose-headers": enclosedCallContract.header,
    [enclosedCallContract.header]: enclosedCallContract.words.taken,
  };
  const send = (async () => Response.json("ok", { headers })) as unknown as typeof fetch;

  test("sets up the connection to a server of another origin before anything is asked of it", async () => {
    using page = new OtherOriginPage("app://localhost", { send });
    await start("https://api.test/api");
    expect(appended).toEqual([{ tag: "link", rel: "preconnect", href: "https://api.test", crossOrigin: "anonymous" }]);
    expect(page.sent).toEqual([]);
  });

  test("holds what encloses a call, so that the app's bundle loads no file for it", async () => {
    using page = new OtherOriginPage("app://localhost", { send });
    await start("https://api.test/api");
    expect("akan:enclosed-calls" in globalThis).toBe(true);
    const base = "https://api.test/api";
    for (const path of ["/1", "/2"]) await (await PageCall.send(`${base}${path}`, {}, base)).text();
    expect(page.sent).toEqual(["GET /api/1", "enclosed GET /api/2"]);
  });

  test("leaves a page of the server's own origin as it is", async () => {
    using _ = new OtherOriginPage("https://api.test", { send });
    await start("https://api.test");
    expect(appended).toEqual([]);
  });

  test("sends the last start's reads enclosed to a server that took them then", async () => {
    using page = new OtherOriginPage("app://localhost", { send });
    const read = { url: "https://api.test/api/self", headers: { Accept: "application/json" }, isSigned: false };
    page.stored[BootReads.storageKeyOf(process.env.AKAN_PUBLIC_APP_NAME ?? "")] = JSON.stringify({
      v: 1,
      account: null,
      reads: [read],
    });
    page.stored["akan:enclosed-calls:https://api.test"] = "https://api.test/api";
    await start("https://api.test");
    await until(() => page.sent.length > 0);
    expect(page.sent).toEqual(["enclosed GET /api/self"]);
  });
});
