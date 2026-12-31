import "../../test/registerDom";
import { describe, expect, test } from "bun:test";
import { GatewayStatusPage } from "./gatewayStatusPage";

const pageOf = (detail: string) => GatewayStatusPage.html({ heading: "The app did not build", detail, note: "Fix it" });
const shown = pageOf(`Could not resolve: "slugify" & 'more' <b>`);

const leftFor = async (answer: () => Response | Promise<Response>, hash = "") => {
  const href = `http://localhost/orders${hash}`;
  const page = new DOMParser().parseFromString(shown, "text/html");
  const script = page.querySelector("script")?.textContent ?? "";
  const asked: { accept: string | null }[] = [];
  const waits: (() => Promise<void>)[] = [];
  const left: string[] = [];
  const parts = {
    document: page,
    location: { href, hash, reload: () => left.push("reload"), replace: (to: string) => left.push(to) },
    fetch: async (_: string, init: RequestInit) => {
      asked.push({ accept: new Headers(init.headers).get("accept") });
      return await answer();
    },
    setTimeout: (poll: () => Promise<void>) => waits.push(poll),
  };
  new Function(...Object.keys(parts), script)(...Object.values(parts));
  await waits[0]?.();
  expect(asked).toEqual([{ accept: "text/html" }]);
  expect(waits).toHaveLength(left.length ? 1 : 2);
  return left;
};

const answering = (body: string | null, status: number) => () => new Response(body, { status });

describe("GatewayStatusPage", () => {
  test("stays while the same is answered, and while nothing or only a proxy in front of it answers", async () => {
    expect(await leftFor(answering(shown, 503))).toEqual([]);
    expect(await leftFor(answering("<html><body><h1>502 Bad Gateway</h1></body></html>", 502))).toEqual([]);
    expect(await leftFor(answering("busy", 429))).toEqual([]);
    expect(await leftFor(() => Promise.reject(new TypeError("Failed to fetch")))).toEqual([]);
  });

  test("asks for its address anew for the page, for another error, and where the page is gone", async () => {
    expect(await leftFor(answering("<main>Orders</main>", 200))).toEqual(["http://localhost/orders"]);
    expect(await leftFor(answering(pageOf("Unexpected }"), 503))).toEqual(["http://localhost/orders"]);
    expect(await leftFor(answering("", 404))).toEqual(["http://localhost/orders"]);
    expect(await leftFor(answering("<h1>Something broke</h1>", 500))).toEqual(["http://localhost/orders"]);
  });

  test("reloads itself where its address has a fragment, which no address is left for", async () => {
    expect(await leftFor(answering("<main>Orders</main>", 200), "#paid")).toEqual(["reload"]);
  });
});
