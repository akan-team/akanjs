import "../../test/registerDom";
import { describe, expect, test } from "bun:test";
import { GatewayStatusPage } from "./gatewayStatusPage";

const pageOf = (detail: string) => GatewayStatusPage.html({ heading: "The app did not build", detail, note: "Fix it" });
const shown = pageOf(`Could not resolve: "slugify" & 'more' <b>`);

const isReloadedFor = async (answer: () => Response | Promise<Response>) => {
  const page = new DOMParser().parseFromString(shown, "text/html");
  const script = page.querySelector("script")?.textContent ?? "";
  const asked: { accept: string | null }[] = [];
  const waits: (() => Promise<void>)[] = [];
  const reloads: string[] = [];
  const parts = {
    document: page,
    location: { href: "http://localhost/orders", reload: () => reloads.push("reload") },
    fetch: async (_: string, init: RequestInit) => {
      asked.push({ accept: new Headers(init.headers).get("accept") });
      return await answer();
    },
    setTimeout: (poll: () => Promise<void>) => waits.push(poll),
  };
  new Function(...Object.keys(parts), script)(...Object.values(parts));
  await waits[0]?.();
  expect(asked).toEqual([{ accept: "text/html" }]);
  expect(waits).toHaveLength(reloads.length ? 1 : 2);
  return reloads.length > 0;
};

const answering = (body: string | null, status: number) => () => new Response(body, { status });

describe("GatewayStatusPage", () => {
  test("stays while the same is answered, and while nothing or only a proxy in front of it answers", async () => {
    expect(await isReloadedFor(answering(shown, 503))).toBe(false);
    expect(await isReloadedFor(answering("<html><body><h1>502 Bad Gateway</h1></body></html>", 502))).toBe(false);
    expect(await isReloadedFor(answering("busy", 429))).toBe(false);
    expect(await isReloadedFor(() => Promise.reject(new TypeError("Failed to fetch")))).toBe(false);
  });

  test("reloads itself for the page, for another error, and where the page is gone", async () => {
    expect(await isReloadedFor(answering("<main>Orders</main>", 200))).toBe(true);
    expect(await isReloadedFor(answering(pageOf("Unexpected }"), 503))).toBe(true);
    expect(await isReloadedFor(answering("", 404))).toBe(true);
    expect(await isReloadedFor(answering("<h1>Something broke</h1>", 500))).toBe(true);
  });
});
