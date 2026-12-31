import "../../test/registerDom";
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { type PageActivity, pageActivityContext, pathContext, router } from "akanjs/client";
import { Err } from "akanjs/common";
import { act, type ReactNode, StrictMode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToReadableStream } from "react-dom/server.browser";
import { mount } from "../testHelpers.fixture";
import Stream from "./Stream";

beforeAll(() => {
  process.env.AKAN_PUBLIC_APP_NAME = "test";
  process.env.AKAN_PUBLIC_REPO_NAME = "akanjs";
  process.env.AKAN_PUBLIC_SERVE_DOMAIN = "akanjs.com";
});

/** A suspending first render has to settle inside an awaited `act`, or React warns and commits nothing. */
const mountAsync = async (node: ReactNode) => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(node);
  });
  return {
    container,
    rerender: async (next: ReactNode) => {
      await act(async () => {
        root.render(next);
      });
    },
    flush: async () => {
      await act(async () => {});
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    },
  };
};

const renderHtml = async (node: ReactNode) => {
  const stream = await renderToReadableStream(node, { onError: () => undefined });
  await stream.allReady;
  return await new Response(stream).text();
};

describe("Load.Stream", () => {
  test("renders a resolved value inline, with no fallback in the first commit", () => {
    const { container, unmount } = mount(
      <Stream of={{ label: "resolved" }} fallback={<span>pending</span>}>
        {(value) => <span>{value.label}</span>}
      </Stream>,
    );
    expect(container.textContent).toBe("resolved");
    unmount();
  });

  test("renders the fallback while a thenable is pending, then the value", async () => {
    let settle!: (value: { label: string }) => void;
    const promise = new Promise<{ label: string }>((resolve) => {
      settle = resolve;
    });
    const { container, flush, unmount } = await mountAsync(
      <Stream of={promise} fallback={<span>pending</span>}>
        {(value) => <span>{value.label}</span>}
      </Stream>,
    );
    expect(container.textContent).toBe("pending");
    expect(container.querySelector("template[data-akan-loading]")).not.toBeNull();
    settle({ label: "arrived" });
    await flush();
    expect(container.textContent).toBe("arrived");
    expect(container.querySelector("template[data-akan-loading]")).toBeNull();
    await unmount();
  });

  test("in a CSR bundle a fresh promise for a drawn value keeps it on screen until the promise settles", async () => {
    const renderEnv = process.env.AKAN_PUBLIC_RENDER_ENV;
    process.env.AKAN_PUBLIC_RENDER_ENV = "csr";
    try {
      const draw = (of: Promise<{ label: string }>) => (
        <Stream of={of} fallback={<span>pending</span>}>
          {(value) => <span>{value.label}</span>}
        </Stream>
      );
      const { container, rerender, flush, unmount } = await mountAsync(draw(Promise.resolve({ label: "first" })));
      await flush();
      expect(container.textContent).toBe("first");
      let settle!: (value: { label: string }) => void;
      await rerender(
        draw(
          new Promise<{ label: string }>((resolve) => {
            settle = resolve;
          }),
        ),
      );
      expect(container.textContent).toBe("first");
      settle({ label: "second" });
      await flush();
      expect(container.textContent).toBe("second");
      await unmount();
    } finally {
      if (renderEnv === undefined) delete process.env.AKAN_PUBLIC_RENDER_ENV;
      else process.env.AKAN_PUBLIC_RENDER_ENV = renderEnv;
    }
  });

  test("in a CSR bundle a value the line fails to read again stays on screen until a read is answered", async () => {
    const renderEnv = process.env.AKAN_PUBLIC_RENDER_ENV;
    process.env.AKAN_PUBLIC_RENDER_ENV = "csr";
    let refreshes = 0;
    router.init({
      type: "csr",
      lang: "en",
      router: {
        push: () => undefined,
        replace: () => undefined,
        back: () => undefined,
        refresh: () => void (refreshes += 1),
      },
    });
    const failing = (error: Error) => {
      const read = Promise.reject<{ label: string }>(error);
      read.catch(() => undefined);
      return read;
    };
    try {
      const draw = (of: Promise<{ label: string }>) => (
        <Stream of={of} fallback={<span>pending</span>}>
          {(value) => <span>{value.label}</span>}
        </Stream>
      );
      const { container, rerender, flush, unmount } = await mountAsync(draw(Promise.resolve({ label: "first" })));
      await flush();
      await rerender(draw(failing(new Err("base.error.serverUnreachable"))));
      await flush();
      expect(container.textContent).toBe("first");
      expect(refreshes).toBe(0);
      window.dispatchEvent(new Event("online"));
      expect(refreshes).toBe(1);

      await rerender(draw(failing(new Error("load failed"))));
      await flush();
      expect(container.querySelector("[role=alert]")).not.toBeNull();
      await rerender(draw(Promise.resolve({ label: "second" })));
      await flush();
      expect(container.textContent).toBe("second");
      await unmount();
    } finally {
      if (renderEnv === undefined) delete process.env.AKAN_PUBLIC_RENDER_ENV;
      else process.env.AKAN_PUBLIC_RENDER_ENV = renderEnv;
    }
  });

  describe("in a CSR bundle, on a page that stays mounted from one address to the next (`remount: false`)", () => {
    const at = (pathname: string, of: Promise<{ label: string }>) => (
      <pathContext.Provider value={{ location: { pathname, pathRoute: { pageState: { remount: false } } } } as never}>
        <Stream of={of} fallback={<span>pending</span>}>
          {(value) => <span>{value.label}</span>}
        </Stream>
      </pathContext.Provider>
    );
    const shown = (container: HTMLElement) =>
      [...container.querySelectorAll("span")].filter((span) => span.style.display !== "none").map((s) => s.textContent);
    let renderEnv: string | undefined;
    beforeEach(() => {
      renderEnv = process.env.AKAN_PUBLIC_RENDER_ENV;
      process.env.AKAN_PUBLIC_RENDER_ENV = "csr";
    });
    afterEach(() => {
      if (renderEnv === undefined) delete process.env.AKAN_PUBLIC_RENDER_ENV;
      else process.env.AKAN_PUBLIC_RENDER_ENV = renderEnv;
    });

    test("a read of the next address shows its fallback, and one of the same address what was drawn", async () => {
      const first = Promise.resolve({ label: "first" });
      const { container, rerender, flush, unmount } = await mountAsync(at("/room/a", first));
      await flush();
      const again = Promise.withResolvers<{ label: string }>();
      await rerender(at("/room/a", again.promise));
      expect(shown(container)).toEqual(["first"]);
      again.resolve({ label: "first again" });
      await flush();
      expect(shown(container)).toEqual(["first again"]);

      const next = Promise.withResolvers<{ label: string }>();
      await rerender(at("/room/b", again.promise));
      expect(shown(container)).toEqual(["first again"]);
      await rerender(at("/room/b", next.promise));
      expect(shown(container)).toEqual(["pending"]);
      next.resolve({ label: "second" });
      await flush();
      expect(shown(container)).toEqual(["second"]);
      await unmount();
    });

    test("a read the line fails there never answers with what the address before read", async () => {
      const { container, rerender, flush, unmount } = await mountAsync(
        at("/room/a", Promise.resolve({ label: "first" })),
      );
      await flush();
      const failed = Promise.reject<{ label: string }>(new Err("base.error.serverUnreachable"));
      failed.catch(() => undefined);
      await rerender(at("/room/b", failed));
      await flush();
      expect(container.querySelector("[role=alert]")).not.toBeNull();
      expect(shown(container)).not.toContain("first");
      await unmount();
    });
  });

  test("in a CSR bundle a read that failed is asked again as the visitor comes back to its page", async () => {
    const renderEnv = process.env.AKAN_PUBLIC_RENDER_ENV;
    process.env.AKAN_PUBLIC_RENDER_ENV = "csr";
    let refreshes = 0;
    const still = { push: () => undefined, replace: () => undefined, back: () => undefined };
    router.init({ type: "csr", lang: "en", router: { ...still, refresh: () => void (refreshes += 1) } });
    const read = Promise.reject<{ label: string }>(new Error("load failed"));
    read.catch(() => undefined);
    const drawIn = (activity: PageActivity) => (
      <pageActivityContext.Provider value={{ activity, focused: activity === "current" }}>
        <Stream of={read}>{(value) => <span>{value.label}</span>}</Stream>
      </pageActivityContext.Provider>
    );
    try {
      const { container, rerender, unmount } = await mountAsync(<StrictMode>{drawIn("current")}</StrictMode>);
      expect(container.querySelector("[role=alert]")).not.toBeNull();
      for (const away of ["prev", "hidden"] as const) {
        refreshes = 0;
        await rerender(<StrictMode>{drawIn(away)}</StrictMode>);
        expect(refreshes).toBe(0);
        await rerender(<StrictMode>{drawIn("current")}</StrictMode>);
        expect(refreshes).toBe(1);
      }
      await unmount();
    } finally {
      if (renderEnv === undefined) delete process.env.AKAN_PUBLIC_RENDER_ENV;
      else process.env.AKAN_PUBLIC_RENDER_ENV = renderEnv;
    }
  });

  test("renders nothing while pending when the fallback is null", async () => {
    const { container, unmount } = await mountAsync(
      <Stream of={new Promise<{ label: string }>(() => undefined)} fallback={null}>
        {(value) => <span>{value.label}</span>}
      </Stream>,
    );
    expect(container.textContent).toBe("");
    await unmount();
  });

  test("server-renders a resolved value into the shell", async () => {
    const html = await renderHtml(
      <Stream of={{ label: "in-shell" }} fallback={<span>pending</span>}>
        {(value) => <span>{value.label}</span>}
      </Stream>,
    );
    expect(html).toContain("in-shell");
    expect(html).not.toContain("pending");
  });

  // The regression this stage exists for: resolving in an effect ships the fallback and nothing else, leaving
  // the markup to the browser.
  test("server-renders a pending thenable's value once it lands", async () => {
    const html = await renderHtml(
      <Stream of={Promise.resolve({ label: "streamed" })} fallback={<span>pending</span>}>
        {(value) => <span>{value.label}</span>}
      </Stream>,
    );
    expect(html).toContain("streamed");
  });

  test("lets a resolved sibling reach the shell while a pending one arrives later in the stream", async () => {
    let release!: (value: { label: string }) => void;
    const held = new Promise<{ label: string }>((resolve) => {
      release = resolve;
    });
    const stream = await renderToReadableStream(
      <div>
        <Stream of={{ label: "shell-now" }} fallback={<span>pending-a</span>}>
          {(value) => <span>{value.label}</span>}
        </Stream>
        <Stream of={held} fallback={<span>pending-b</span>}>
          {(value) => <span>{value.label}</span>}
        </Stream>
      </div>,
    );
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    const first = decoder.decode((await reader.read()).value);
    expect(first).toContain("shell-now");
    expect(first).toContain("pending-b");
    expect(first).not.toContain("streamed-later");

    release({ label: "streamed-later" });
    let rest = "";
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) rest += decoder.decode(chunk.value);
    expect(rest).toContain("streamed-later");
  });

  // Past the shell React cannot turn a failure into a status code: the boundary must degrade and the stream close.
  test("a thenable that rejects after the shell degrades the boundary, not the stream", async () => {
    const seen: unknown[] = [];
    const collect = (reason: unknown) => seen.push(reason);
    process.on("unhandledRejection", collect);
    try {
      let fail!: (error: Error) => void;
      const held = new Promise<{ label: string }>((_, reject) => {
        fail = reject;
      });
      const errors: string[] = [];
      const stream = await renderToReadableStream(
        <div>
          <span>shell-now</span>
          <Stream of={held} fallback={<span>pending-b</span>}>
            {(value) => <span>{value.label}</span>}
          </Stream>
        </div>,
        { onError: (error) => void errors.push(error instanceof Error ? error.message : String(error)) },
      );
      stream.allReady.catch(() => {});
      const reader = stream.getReader();
      const decoder = new TextDecoder();
      const first = decoder.decode((await reader.read()).value);
      expect(first).toContain("shell-now");
      expect(first).toContain("pending-b");

      fail(new Error("slice load failed"));
      let rest = "";
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read())
        rest += decoder.decode(chunk.value);

      expect(errors).toContain("slice load failed");
      expect(rest).toContain("$RX");
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(seen).toEqual([]);
    } finally {
      process.off("unhandledRejection", collect);
    }
  });

  test("a rejected thenable renders a notice in its place and leaves the rest of the page", async () => {
    const failing = Promise.reject(new Error("load failed"));
    const { container, flush, unmount } = await mountAsync(
      <div>
        <span>sibling</span>
        <Stream of={failing} fallback={<span>pending</span>}>
          {() => <span>never</span>}
        </Stream>
      </div>,
    );
    await flush();
    expect(container.querySelector("span")?.textContent).toBe("sibling");
    const notice = container.querySelector('[role="alert"]');
    expect(notice?.querySelector("p")?.textContent).toBe("base.loadFailed");
    expect(notice?.textContent).toContain("load failed");
    expect(notice?.querySelector("button")?.textContent).toBe("base.retry");
    expect(container.textContent).not.toContain("never");
    await unmount();
  });

  test("leaves the retry out of the notice in an MCP App view, whose host owns the frame and refreshes nothing", async () => {
    globalThis.__AKAN_EMBED__ = { kind: "mcp-app" };
    try {
      const { container, flush, unmount } = await mountAsync(
        <Stream of={Promise.reject(new Error("load failed"))}>{() => <span>never</span>}</Stream>,
      );
      await flush();
      expect(container.querySelector('[role="alert"]')).not.toBeNull();
      expect(container.querySelector("button")).toBeNull();
      await unmount();
    } finally {
      globalThis.__AKAN_EMBED__ = undefined;
    }
  });

  test("hands a function `error` the rejection and a retry", async () => {
    const failing = Promise.reject(new Error("load failed"));
    const seen: { message?: string; retry?: unknown } = {};
    const { container, flush, unmount } = await mountAsync(
      <Stream
        of={failing}
        error={(error, retry) => {
          seen.message = (error as Error).message;
          seen.retry = retry;
          return <span>custom failure</span>;
        }}
      >
        {() => <span>never</span>}
      </Stream>,
    );
    await flush();
    expect(container.textContent).toBe("custom failure");
    expect(seen.message).toBe("load failed");
    expect(typeof seen.retry).toBe("function");
    await unmount();
  });

  test("draws nothing for a not-found or redirect the server raised below the route, which the host answers", async () => {
    for (const digest of ["AKAN_NOT_FOUND", "AKAN_REDIRECT;replace;307;%2Fen%2Ftarget"]) {
      const failing = Promise.reject(Object.assign(new Error("route control"), { digest }));
      const { container, flush, unmount } = await mountAsync(
        <div>
          <span>sibling</span>
          <Stream of={failing}>{() => <span>never</span>}</Stream>
        </div>,
      );
      await flush();
      expect(container.textContent).toBe("sibling");
      await unmount();
    }
  });

  test("renders `error` in place of a rejected thenable", async () => {
    const failing = Promise.reject(new Error("load failed"));
    const { container, flush, unmount } = await mountAsync(
      <Stream of={failing} fallback={<span>pending</span>} error={<span>custom failure</span>}>
        {() => <span>never</span>}
      </Stream>,
    );
    await flush();
    expect(container.textContent).toBe("custom failure");
    await unmount();
  });

  test("a new thenable after a failure renders its value", async () => {
    const view = (of: Promise<{ label: string }>) => (
      <Stream of={of} fallback={<span>pending</span>}>
        {(value) => <span>{value.label}</span>}
      </Stream>
    );
    const { container, rerender, flush, unmount } = await mountAsync(view(Promise.reject(new Error("load failed"))));
    await flush();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    await rerender(view(Promise.resolve({ label: "reloaded" })));
    await flush();
    expect(container.textContent).toBe("reloaded");
    await unmount();
  });

  test("hydrates a server-rendered page whose stream rejected, keeping its sibling's node and drawing the notice", async () => {
    const page = (of: Promise<{ label: string }>) => (
      <div>
        <span id="sibling">sibling</span>
        <Stream of={of} fallback={<span>pending</span>}>
          {(value) => <span>{value.label}</span>}
        </Stream>
      </div>
    );
    const refused = () => {
      const promise = Promise.reject(new Error("refused"));
      promise.catch(() => undefined);
      return promise;
    };
    const container = document.createElement("div");
    container.innerHTML = await renderHtml(page(refused()));
    document.body.appendChild(container);
    const sibling = container.querySelector("#sibling");
    const uncaught: unknown[] = [];
    let root: ReturnType<typeof hydrateRoot> | undefined;
    await act(async () => {
      root = hydrateRoot(container, page(refused()), {
        onUncaughtError: (error) => void uncaught.push(error),
        onCaughtError: () => undefined,
        onRecoverableError: () => undefined,
      });
    });
    await act(async () => {});
    expect(container.querySelector("#sibling")).toBe(sibling);
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(uncaught).toEqual([]);
    await act(async () => {
      root?.unmount();
    });
    container.remove();
  });
});
