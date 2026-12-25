import "../../test/registerDom";
import { afterEach, describe, expect, test } from "bun:test";
import { act, Suspense, use } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToReadableStream } from "react-dom/server.edge";
import { streamedPartsSource } from "./streamedParts";

interface PartScripts {
  $RT?: number;
  $RB?: unknown[];
  $RV?: unknown;
  $RC?: unknown;
  $RS?: (part: string, hole: string) => void;
}
const scripts = globalThis as PartScripts;
let root: Root | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  for (const name of ["$RT", "$RB", "$RV", "$RC", "$RS"] as const) Reflect.deleteProperty(scripts, name);
  document.body.replaceChildren();
});

const Part = ({ of, children }: { of: Promise<string>; children?: React.ReactNode }) => (
  <section id={use(of)}>{children}</section>
);
const Page = ({ outer, inner }: { outer: Promise<string>; inner: Promise<string> }) => (
  <main>
    <Suspense fallback={null}>
      <Part of={outer}>
        <Part of={inner} />
      </Part>
    </Suspense>
  </main>
);

//* The page as React sends it when its outer part comes before what stands inside it, and then runs its scripts.
const arrive = async () => {
  const outer = Promise.withResolvers<string>();
  const inner = Promise.withResolvers<string>();
  const stream = await renderToReadableStream(<Page outer={outer.promise} inner={inner.promise} />);
  const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
  let html = (await reader.read()).value ?? "";
  outer.resolve("outer");
  html += (await reader.read()).value ?? "";
  inner.resolve("inner");
  for (let next = await reader.read(); !next.done; next = await reader.read()) html += next.value;
  document.body.innerHTML = `<div id="root">${html.replace("</main>", "</main></div>")}`;
  const texts = [...document.querySelectorAll("script")].map((script) => {
    script.remove();
    return script.textContent;
  });
  new Function("self", streamedPartsSource)(globalThis);
  return {
    page: <Page outer={outer.promise} inner={inner.promise} />,
    run: () => {
      //? React's scripts assign globals without declaring them, which only sloppy code may.
      for (const text of texts) if (text.includes("$RC") || text.includes("$RS")) (0, eval)(text);
    },
  };
};
const shown = () => document.querySelector("main > #outer > #inner");

describe("late parts of a streamed page", () => {
  test("are shown when asked, not 300ms after the paint before them, and hydrate as they are", async () => {
    const { page, run } = await arrive();
    scripts.$RT = performance.now();
    run();
    expect(shown()).toBeNull();
    expect(document.querySelector("[hidden] #inner")).not.toBeNull();

    globalThis.__AKAN_SHOW_PARTS__?.();
    const part = shown();
    expect(part).not.toBeNull();
    expect(document.querySelector("[hidden]")).toBeNull();

    const recovered: unknown[] = [];
    const container = document.getElementById("root") as HTMLElement;
    await act(async () => {
      root = hydrateRoot(container, page, { onRecoverableError: (error) => recovered.push(error) });
    });
    expect(recovered).toEqual([]);
    expect(shown()).toBe(part);
  });

  test("asks for nothing on a page with no late part, or before one came", () => {
    new Function("self", streamedPartsSource)(globalThis);
    expect(() => globalThis.__AKAN_SHOW_PARTS__?.()).not.toThrow();
    scripts.$RB = [];
    scripts.$RV = () => {
      throw new Error("shown with nothing to show");
    };
    expect(() => globalThis.__AKAN_SHOW_PARTS__?.()).not.toThrow();
  });

  test("a part whose place is gone is dropped instead of ending the script with an error", async () => {
    const { run } = await arrive();
    const hole = document.querySelector("[hidden] #outer template[id^='P:']");
    expect(hole).not.toBeNull();
    hole?.remove();
    expect(run).not.toThrow();
    globalThis.__AKAN_SHOW_PARTS__?.();
    expect(document.querySelector("main > #outer")).not.toBeNull();
    expect(document.getElementById("inner")).toBeNull();
  });
});
