import "../test/registerDom";
import { beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { installMockHost } from "@akanjs/native/core/testing";
import type { ReactNode } from "react";
import type { CsrRouteDeclaration } from "./CsrLazyRoute";
import type { CsrRouteContext, CsrRouteModuleEntry } from "./CsrRouteTable";

type RootProps = { children?: ReactNode; params: { lang: string } };

let client: typeof import("akanjs/client");
let CSR: typeof import("../ui/System/CSR").CSR;
let bootCsr: typeof import("./bootCsr").bootCsr;
let confirms = 0;
let trials = 0;

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  Object.assign(process.env, {
    AKAN_PUBLIC_APP_NAME: "test",
    AKAN_PUBLIC_REPO_NAME: "akanjs",
    AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
    AKAN_PUBLIC_RENDER_ENV: "csr",
    AKAN_PUBLIC_OPERATION_MODE: "local",
    AKAN_PUBLIC_ENV: "testing",
  });
  installMockHost({
    platform: "linux",
    plugins: { updates: { methods: { notifyReady: () => void (confirms += 1) }, events: ["progress"] } },
  });
  client = await import("akanjs/client");
  const idle = () => undefined;
  client.registerClientRuntime({
    msg: {},
    usePage: () => ({ path: "/", lang: "en", l: (key: string) => key }),
    fetch: { instance: { connect: idle, connectOnUse: idle }, ws: { on: idle, off: idle } },
  } as never);
  ({ CSR } = await import("../ui/System/CSR"));
  ({ bootCsr } = await import("./bootCsr"));
});

//? What confirms a release is one per page load, so each trial reads the module afresh.
beforeEach(async () => {
  confirms = 0;
  trials += 1;
  const fresh = (await import(`./nativeUpdates?trial=${trials}`)) as typeof import("./nativeUpdates");
  mock.module("./nativeUpdates", () => fresh);
});

const pageOf = (loader: () => Promise<unknown>, declaration: Partial<CsrRouteDeclaration> = {}) =>
  ({ loader, declaration: { args: [], ...declaration } }) as unknown as CsrRouteModuleEntry;

const drawing = (text: string) => async () => ({ default: client.page().render(() => <p>{text}</p>) });

//? WebKit answers a second import of a module whose first import threw with what it had set by then: nothing, or a
//? default export that the throw came after.
const throwingOnImport = (then: () => Promise<unknown> = async () => ({ default: undefined })) => {
  let imports = 0;
  return async () => {
    imports += 1;
    if (imports === 1) throw new Error("threw on import");
    return await then();
  };
};

const until = async (check: () => boolean, what: string) => {
  for (const started = Date.now(); !check(); await Bun.sleep(10))
    if (Date.now() - started > 10_000) throw new Error(`${what} never came: ${document.body.textContent}`);
  await Bun.sleep(50);
};
const currentPage = () => document.querySelector("[data-page-type=current]");
const shows = (text: string) =>
  until(() => !!currentPage()?.textContent?.includes(text), `a current page with "${text}"`);

//? A page is looked at twice, 50 ms apart, before it confirms.
const verdict = async () => {
  await Bun.sleep(250);
  return confirms;
};

const start = async (routes: CsrRouteContext) => {
  document.body.innerHTML = `<div id="root"></div>`;
  window.__AKAN_MOBILE_TARGET__ = { name: "test" };
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL("http://localhost/");
  const Root = ({ children, params }: RootProps) => (
    <CSR.Provider of={Root as never} appName="test" params={params} env={{} as never} fonts={[]} reconnect={false}>
      {children}
    </CSR.Provider>
  );
  await bootCsr({ "./__root_layout.tsx": (async () => ({ default: Root })) as never, ...routes });
  await until(() => !!currentPage(), "the first page's frame");
};

describe("a release on trial", () => {
  test("whose index redirects is confirmed once the page it lands on works", async () => {
    await start({
      "./_index.tsx": pageOf(async () => ({ default: client.page().render(() => client.router.redirect("/home")) })),
      "./home.tsx": pageOf(drawing("home")),
    });
    await shows("home");
    await until(() => confirms > 0, "the confirmation");
    expect(await verdict()).toBe(1);
  });

  test("whose index redirects to a page that throws on import is not confirmed", async () => {
    await start({
      "./_index.tsx": pageOf(async () => ({ default: client.page().render(() => client.router.redirect("/home")) })),
      "./home.tsx": pageOf(throwingOnImport()),
    });
    await shows("base.pageLoadFailed");
    expect(await verdict()).toBe(0);
  });

  test("whose index sends a visitor to a sign-in page that throws on import is not confirmed", async () => {
    const members = client
      .page()
      .guard(async () => {
        await Bun.sleep(150);
        client.router.redirect("/signin");
      })
      .render(() => <p>members</p>);
    await start({
      "./_index.tsx": pageOf(async () => ({ default: members }), { hasGuard: true }),
      "./signin.tsx": pageOf(throwingOnImport()),
    });
    await shows("base.pageLoadFailed");
    expect(await verdict()).toBe(0);
  });

  test("whose first request is slow is confirmed within a second, before its visitor closes the app", async () => {
    const waiting = client
      .page()
      .guard(() => new Promise<never>(() => undefined))
      .render(() => <p>members</p>);
    const { NativeUpdates } = await import("./nativeUpdates");
    //? Its own end after 2 s would confirm too: now only the looks do, however slow the machine is.
    Object.assign(NativeUpdates, { maxWaitMs: 60_000 });
    await start({ "./_index.tsx": pageOf(async () => ({ default: waiting }), { hasGuard: true }) });
    await until(() => confirms > 0, "the confirmation");
    expect([confirms, NativeUpdates.maxLooks * NativeUpdates.lookEveryMs]).toEqual([1, 500]);
  });

  test("that a link opens on a page that throws on import, before the index is in, is not confirmed", async () => {
    await start({
      "./_index.tsx": pageOf(() => new Promise(() => undefined)),
      "./linked.tsx": pageOf(throwingOnImport()),
    });
    client.router.push("/linked");
    await shows("base.pageLoadFailed");
    expect(await verdict()).toBe(0);
  });

  test("that a link opens on a page that throws after its default export, before the index is in, is not confirmed", async () => {
    await start({
      "./_index.tsx": pageOf(() => new Promise(() => undefined)),
      "./linked.tsx": pageOf(throwingOnImport(drawing("half a page"))),
    });
    client.router.push("/linked");
    await until(() => !!currentPage()?.textContent, "a current page with something on it");
    expect(await verdict()).toBe(0);
  });

  test("that a link opens under a layout that throws after its default export, before the index is in, is not confirmed", async () => {
    const plain = async () => ({ default: client.layout().render(({ children }) => <div>{children}</div>) });
    await start({
      "./_index.tsx": pageOf(() => new Promise(() => undefined)),
      "./org/_layout.tsx": pageOf(throwingOnImport(plain)),
      "./org/linked.tsx": pageOf(drawing("linked")),
    });
    client.router.push("/org/linked");
    await until(() => !!currentPage()?.textContent, "a current page with something on it");
    expect(await verdict()).toBe(0);
  });

  test("whose first page never finishes loading is not confirmed by another page", async () => {
    await start({
      "./_index.tsx": pageOf(() => new Promise(() => undefined)),
      "./other.tsx": pageOf(drawing("other")),
    });
    client.router.push("/other");
    await shows("other");
    expect(await verdict()).toBe(0);
  });
});
