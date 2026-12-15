import "../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import { parseSearchParams } from "akanjs/common";
import { act, createContext, type ReactNode, Suspense, use, useContext, useMemo } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToReadableStream } from "react-dom/server.browser";
import { defaultPageState } from "./frameConfig";
import { ShellState } from "./shellState";

beforeAll(() => {
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL("http://localhost/en/cloud");
});

const LayoutValue = createContext<object | null>(null);

const Layout = ({ children }: { children: ReactNode }) => {
  const path = ShellState.use("path");
  const searchParams = ShellState.use("searchParams");
  const pageState = ShellState.use("pageState");
  const value = useMemo(() => ({ path, searchParams, pageState }), [path, searchParams, pageState]);
  return <LayoutValue.Provider value={value}>{children}</LayoutValue.Provider>;
};

const Page = ({ ready }: { ready: PromiseLike<void> }) => {
  use(ready);
  useContext(LayoutValue);
  return <p id="page">page</p>;
};

const tree = (ready: PromiseLike<void>) => (
  <Layout>
    <main>
      <Suspense fallback={null}>
        <Page ready={ready} />
      </Suspense>
    </main>
  </Layout>
);

const renderOnServer = async (node: ReactNode) => {
  const saved = (["window", "document"] as const).map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
  );
  for (const [name] of saved) Reflect.deleteProperty(globalThis, name);
  try {
    return await new Response(await renderToReadableStream(node)).text();
  } finally {
    for (const [name, descriptor] of saved) if (descriptor) Object.defineProperty(globalThis, name, descriptor);
  }
};

describe("ShellState while a page below a layout is still hydrating", () => {
  test("the location sync after mount keeps the page's server HTML", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const served = Object.assign(Promise.resolve(), { status: "fulfilled", value: undefined });
    container.innerHTML = await renderOnServer(tree(served));
    globalThis.__AKAN_SHELL_STATE__ = undefined;
    const serverPage = container.querySelector("#page");

    let release = () => {};
    const loading = new Promise<void>((resolve) => {
      release = resolve;
    });
    let root: ReturnType<typeof hydrateRoot> | null = null;
    await act(async () => {
      root = hydrateRoot(container, tree(loading), { onRecoverableError: () => undefined });
    });
    await act(async () => {
      const { pathname, search } = window.location;
      ShellState.set({
        pathname,
        path: "/cloud",
        searchParams: parseSearchParams(search),
        pageState: { ...defaultPageState },
      });
    });
    await act(async () => {
      release();
      await loading;
    });

    expect(serverPage).not.toBeNull();
    expect(container.querySelector("#page")).toBe(serverPage);
    act(() => root?.unmount());
    container.remove();
  });
});
