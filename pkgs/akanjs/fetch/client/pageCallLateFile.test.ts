import { expect, mock, test } from "bun:test";
import { enclosedCallContract } from "../../common/enclosedCall";
import { HttpClient } from "./httpClient";
import { OtherOriginPage } from "./otherOriginPage.fixture";

const { header, words } = enclosedCallContract;

//? In a file of its own: once another test has loaded the late file, a mock of it that never settles is not used.
test("a page's calls wait for no late file that its server's word has it ask for", async () => {
  const headers = {
    "access-control-allow-origin": "app://localhost",
    "access-control-allow-headers": "content-type",
    "access-control-expose-headers": header,
    [header]: words.taken,
  };
  using page = new OtherOriginPage("app://localhost", {
    send: (async () => Response.json("ok", { headers })) as unknown as typeof fetch,
  });
  let asked = 0;
  mock.module("./enclosedCalls", () => {
    asked += 1;
    return new Promise(() => undefined);
  });
  const http = new HttpClient("https://api.test/api");
  for (const path of ["/self", "/self/2"]) {
    const answer = http.get(path, { timeout: 200 }).catch((error: { error?: string }) => error.error);
    expect(await Promise.race([answer, Bun.sleep(1_000).then(() => "neither an answer nor a timeout")])).toBe("ok");
    expect(page.take()).toEqual([`OPTIONS /api${path}`, `GET /api${path}`]);
  }
  expect(asked).toBe(1);
});
