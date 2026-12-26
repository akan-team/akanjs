import { afterAll, beforeEach, expect, test } from "bun:test";
import { CallerHops } from "../../signal/callerHops";
import { HttpClient } from "./httpClient";
import { forwardedVisitorHeaders } from "./requestScope";

const seen: [string, string | null][] = [];
const other = Bun.serve({
  port: 0,
  fetch: (req) => {
    seen.push(["other", req.headers.get(CallerHops.header)]);
    return new URL(req.url).pathname === "/back" ? Response.redirect(`${own.url}end`) : Response.json("stored");
  },
});
const own: Bun.Server<undefined> = Bun.serve({
  port: 0,
  fetch: (req) => {
    seen.push(["own", req.headers.get(CallerHops.header)]);
    const { pathname } = new URL(req.url);
    if (pathname === "/end") return Response.json("own");
    const to = { "/moved": `${own.url}away`, "/around": `${other.url}back` }[pathname] ?? `${other.url}file`;
    return Response.redirect(to, 302);
  },
});
afterAll(async () => {
  await Promise.all([own.stop(true), other.stop(true)]);
});
beforeEach(() => {
  seen.length = 0;
});

test("a page's call hands on what its caller came by as far as a redirect stays on its own server", async () => {
  const headers = forwardedVisitorHeaders(new Map([[CallerHops.header, "sealed"]]));
  expect(await new HttpClient(own.url.origin).get<string>("/moved", { headers })).toBe("stored");
  expect(seen).toEqual([
    ["own", "sealed"],
    ["own", "sealed"],
    ["other", null],
  ]);
});

test("a page's call has it again where another server sends it back to its own", async () => {
  const headers = forwardedVisitorHeaders(new Map([[CallerHops.header, "sealed"]]));
  expect(await new HttpClient(own.url.origin).get<string>("/around", { headers })).toBe("own");
  expect(seen).toEqual([
    ["own", "sealed"],
    ["other", null],
    ["own", "sealed"],
  ]);
});
