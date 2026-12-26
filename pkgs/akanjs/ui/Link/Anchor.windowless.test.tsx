import { beforeAll, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { setTestEnv } from "../../store/store.fixture";

let Link: typeof import("./index").Link;

beforeAll(async () => {
  setTestEnv("linktest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l: (key: string) => key }) } as never);
  ({ Link } = await import("./index"));
});

test("a CSR link drawn to a string, where there is no window, has its plain address", () => {
  expect(typeof window).toBe("undefined");
  const hrefOf = (href: string) =>
    /<a[^>]*?\shref="([^"]*)"/.exec(renderToStaticMarkup(<Link href={href}>Go</Link>))?.[1];
  expect(["/orders?tab=open#last", "#notes", "https://example.com/x"].map(hrefOf)).toEqual([
    "/en/orders?tab=open#last",
    "/#notes",
    "https://example.com/x",
  ]);
});
