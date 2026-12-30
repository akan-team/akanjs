import { describe, expect, mock, test } from "bun:test";
import { enclosedCallContract } from "../../common/enclosedCall";
import { HttpClient } from "./httpClient";
import { OtherOriginPage } from "./otherOriginPage.fixture";
import { PageCall } from "./pageCall";

const base = "https://api.test/api";
const readable = { "access-control-allow-origin": "app://localhost", "access-control-allow-headers": "content-type" };
const send = (async () => Response.json("ok", { headers: readable })) as unknown as typeof fetch;

describe("what a page carries to call its server", () => {
  test("is nothing of enclosed calls, which come in one file more where the server is of another origin", async () => {
    const { outputs } = await Bun.build({
      entrypoints: [`${import.meta.dir}/httpClient.ts`],
      target: "browser",
      splitting: true,
    });
    const [atOnce = "", ...later] = await Promise.all(outputs.map((output) => output.text()));
    expect(atOnce).toContain("class PageCall");
    expect(atOnce).not.toContain(enclosedCallContract.type);
    expect(later).toHaveLength(1);
    expect(later[0]).toContain(enclosedCallContract.type);
  });

  test("is waited for by no call that outlives its page", () => {
    using page = new OtherOriginPage("app://localhost", { send });
    void PageCall.send(`${base}/leaving`, { method: "POST", body: "bye", keepalive: true }, base);
    expect(page.sent).toEqual(["POST /api/leaving"]);
  });

  test("is no more for a page of no origin, which no server lets in", () => {
    using page = new OtherOriginPage("null", { send });
    void PageCall.send(`${base}/self`, {}, base).catch(() => undefined);
    expect(page.sent).toEqual(["GET /api/self"]);
  });

  test("leaves a call to go by itself where that file is not to be had", async () => {
    using page = new OtherOriginPage("app://localhost", { send });
    let isAsked = false;
    mock.module("./enclosedCalls", () => {
      isAsked = true;
      throw new TypeError("Failed to fetch dynamically imported module");
    });
    expect(await (await PageCall.send(`${base}/self`, {}, base)).json()).toBe("ok");
    expect([isAsked, page.sent]).toEqual([true, ["GET /api/self"]]);
  });

  test("holds back no call while that file is on its way", async () => {
    using page = new OtherOriginPage("app://localhost", { send });
    mock.module("./enclosedCalls", () => new Promise(() => undefined));
    const http = new HttpClient(base);
    const answer = http.get("/self", { timeout: 200 }).catch((error: { error?: string }) => error.error);
    expect(await Promise.race([answer, Bun.sleep(1_000).then(() => "neither an answer nor a timeout")])).toBe("ok");
    expect(page.sent).toEqual(["OPTIONS /api/self", "GET /api/self"]);
  });
});
