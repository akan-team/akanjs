import "../../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import { hydrating, renderOnServer } from "../hydration.fixture";
import { setTestEnv } from "../testHelpers.fixture";

let ClientWrapper: typeof import("./Client").ClientWrapper;
let dayjs: typeof import("akanjs/base").dayjs;

beforeAll(async () => {
  setTestEnv("clientdatelocale");
  ({ ClientWrapper } = await import("./Client"));
  ({ dayjs } = await import("akanjs/base"));
});

const Day = () => <p>{dayjs("2026-12-25").format("dddd")}</p>;
const pageIn = (lang: string): ReactNode => (
  <ClientWrapper lang={lang} reconnect={false} serverLocale>
    <Day />
  </ClientWrapper>
);

describe("a date in a client component of a server-rendered page", () => {
  test("is hydrated in the page's language, and follows a move to a page in another", async () => {
    const html = await renderOnServer(pageIn("ko"), { url: "http://localhost/ko" });
    expect(html).toContain("금요일");

    const { container, errors, root } = await hydrating(html, pageIn("ko"));
    expect(errors).toEqual([]);
    expect(container.textContent).toBe("금요일");

    await act(async () => root.render(pageIn("en")));
    expect(container.textContent).toBe("Friday");
    await act(async () => root.unmount());
    container.remove();
  });
});
