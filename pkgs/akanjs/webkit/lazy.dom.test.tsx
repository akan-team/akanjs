import "../test/registerDom";
import { afterEach, describe, expect, test } from "bun:test";
import { act, type ReactNode, StrictMode, Suspense, useEffect, useState } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToReadableStream } from "react-dom/server.browser";
import { type PageActivity, pageActivityContext } from "../client/csrTypes";
import { LateCode } from "../client/lateCode";
import { ScreenSettle } from "../store/agent/ScreenSettle";
import { lazy } from "./lazy";

const Body = ({ num }: { num: number }) => <p>body {num}</p>;
const fallback = { loading: () => <i>loading</i> };

const lateBody = () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { release, load: () => gate.then(() => ({ default: Body })) };
};

const renderOnServer = async (node: ReactNode) => {
  const stream = await renderToReadableStream(node);
  await stream.allReady;
  return new Response(stream).text();
};

let root: Root | undefined;
const container = () => document.body.appendChild(document.createElement("div"));

afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
});

//? Every text the container held after a commit, a frame of the fallback included.
const textsWhile = async (box: HTMLElement, run: () => Promise<void>) => {
  const seen: string[] = [];
  const observer = new MutationObserver(() => seen.push(box.textContent ?? ""));
  observer.observe(box, { childList: true, characterData: true, subtree: true });
  await run();
  await new Promise((resolve) => setTimeout(resolve, 0));
  observer.disconnect();
  return [...new Set(seen)];
};

describe("lazy in a browser", () => {
  test("a piece still on its way counts as a load, with a fallback or without, until it is drawn", async () => {
    for (const option of [{ suspense: true }, { suspense: true, ...fallback }, { ssr: false }]) {
      const box = container();
      const { release, load } = lateBody();
      const Piece = lazy(load, option);
      await act(async () => {
        root = createRoot(box);
        root.render(<Piece num={1} />);
      });
      expect([option, ScreenSettle.isLoading()]).toEqual([option, true]);
      await act(async () => release());
      expect([box.textContent, ScreenSettle.isLoading()]).toEqual(["body 1", false]);
      await act(async () => root?.unmount());
    }
  });

  test("a piece on its way draws nothing but its own fallback, and is counted once under StrictMode", async () => {
    const box = container();
    const { release, load } = lateBody();
    const Piece = lazy(load, { suspense: true });
    await act(async () => {
      root = createRoot(box);
      root.render(
        <StrictMode>
          <Piece num={1} />
        </StrictMode>,
      );
    });
    expect([box.childNodes.length, ScreenSettle.isLoading()]).toEqual([0, true]);
    const settled = ScreenSettle.loaded({ timeoutMs: 60_000 });
    await act(async () => release());
    expect([await settled, box.innerHTML, ScreenSettle.isLoading()]).toEqual([true, "<p>body 1</p>", false]);
  });

  test("a piece on its way is waited for while its page is in front, and once nobody draws it no more", async () => {
    const { load } = lateBody();
    const Piece = lazy(load, { suspense: true });
    const show = async (activity: PageActivity) => {
      await act(async () =>
        root?.render(
          <pageActivityContext.Provider value={{ activity, focused: activity === "current" }}>
            <Piece num={1} />
          </pageActivityContext.Provider>,
        ),
      );
      return ScreenSettle.isLoading();
    };
    root = createRoot(container());
    expect([await show("current"), await show("prev"), await show("current")]).toEqual([true, false, true]);
    const copy = `${import.meta.dir}/../client/lateCode.ts?another-bundle`;
    const { LateCode: Copy } = (await import(copy)) as typeof import("../client/lateCode");
    expect([Copy === LateCode, Copy.isAwaited]).toEqual([false, true]);
    await act(async () => root?.unmount());
    expect(ScreenSettle.isLoading()).toBe(false);
  });

  test("the server's HTML stays until the code is in, whatever its props become meanwhile", async () => {
    const Served = lazy(async () => ({ default: Body }), { suspense: true, ...fallback });
    const box = container();
    box.innerHTML = await renderOnServer(<Served num={1} />);
    const { release, load } = lateBody();
    const Piece = lazy(load, { suspense: true, ...fallback });
    let setNum: (num: number) => void = () => undefined;
    const App = () => {
      const [num, set] = useState(1);
      setNum = set;
      return <Piece num={num} />;
    };
    const recovered: unknown[] = [];
    const seen = await textsWhile(box, async () => {
      await act(async () => {
        root = hydrateRoot(box, <App />, { onRecoverableError: (error) => recovered.push(error) });
      });
      await act(async () => setNum(2));
      expect(box.textContent).toBe("body 1");
      await act(async () => release());
    });

    expect(box.textContent).toBe("body 2");
    expect(seen).not.toContain("loading");
    expect(recovered).toEqual([]);
  });

  test("what was typed into the server's HTML is kept when an effect changes the props before the code is in", async () => {
    const Field = ({ num }: { num: number }) => (
      <label>
        {num} <input />
      </label>
    );
    const Served = lazy(async () => ({ default: Field }), { suspense: true, ...fallback });
    const box = container();
    box.innerHTML = await renderOnServer(<Served num={1} />);
    const Piece = lazy(
      async () => {
        await Bun.sleep(5);
        return { default: Field };
      },
      { suspense: true, ...fallback },
    );
    const App = () => {
      const [num, setNum] = useState(1);
      useEffect(() => setNum(2), []);
      return <Piece num={num} />;
    };
    const field = box.querySelector("input");
    if (field) field.value = "typed";
    const seen = await textsWhile(box, async () => {
      await act(async () => {
        root = hydrateRoot(box, <App />);
      });
      await act(async () => await Bun.sleep(20));
    });

    expect(seen).not.toContain("loading");
    expect(box.textContent).toBe("2 ");
    expect(box.querySelector("input")).toBe(field);
    expect(field?.value).toBe("typed");
  });

  test("a piece whose code is in is drawn at once, without its fallback", async () => {
    for (const option of [undefined, { suspense: true, ...fallback }, { ssr: false, ...fallback }]) {
      let fetchedNum = 0;
      const Piece = lazy(async () => {
        fetchedNum++;
        return { default: Body };
      }, option);
      await Piece.preload();
      await Piece.preload();
      const box = container();
      const seen = await textsWhile(box, () =>
        act(async () => {
          root = createRoot(box);
          root.render(
            <Suspense fallback="outer">
              <Piece num={3} />
            </Suspense>,
          );
        }),
      );

      expect(seen, JSON.stringify(option)).toEqual(["body 3"]);
      expect(fetchedNum).toBe(1);
      await act(async () => root?.unmount());
    }
  });

  test("a piece drawn on the server as its fallback only hydrates to it, then shows the code", async () => {
    const { release, load } = lateBody();
    const Piece = lazy(load, { ssr: false, ...fallback });
    const box = container();
    box.innerHTML = "<i>loading</i>";
    const recovered: unknown[] = [];
    await act(async () => {
      root = hydrateRoot(box, <Piece num={4} />, { onRecoverableError: (error) => recovered.push(error) });
    });
    expect(box.textContent).toBe("loading");
    await act(async () => release());

    expect(box.textContent).toBe("body 4");
    expect(recovered).toEqual([]);
  });

  test("code that failed ahead is asked for again when the piece is drawn", async () => {
    let tryNum = 0;
    const Piece = lazy(async () => {
      if (++tryNum === 1) throw new TypeError("offline");
      return { default: Body };
    });
    await Piece.preload();
    const box = container();
    await act(async () => {
      root = createRoot(box);
      root.render(
        <Suspense fallback="outer">
          <Piece num={5} />
        </Suspense>,
      );
    });

    expect(box.textContent).toBe("body 5");
    expect(tryNum).toBe(2);
  });
});
