import "../test/registerDom";
import { afterEach, describe, expect, test } from "bun:test";
import { act, type ReactNode, Suspense, use } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToReadableStream } from "react-dom/server.browser";
import { pass, useFakeClock } from "../test/fakeClock.fixture";
import { Portal } from "./Portal";

useFakeClock();

const wait = (ms: number) => act(async () => void (await pass(ms)));
const shown = '<button type="button">Action</button>';

const Code = ({ from }: { from: Promise<void> }) => {
  use(from);
  return <p>chart</p>;
};

let root: Root | undefined;
afterEach(() => act(() => root?.unmount()));

//? React adds no listeners to the document after a root of the same file has mounted into an element of it.
const open = async (partOf: (code: ReactNode) => ReactNode) => {
  const { promise, resolve } = Promise.withResolvers<void>();
  const pageOf = (from: Promise<void>) => (
    <html>
      <head />
      <body>
        <Portal id="late">
          <button type="button">Action</button>
        </Portal>
        <Suspense fallback={null}>
          <section>{partOf(<Code from={from} />)}</section>
        </Suspense>
      </body>
    </html>
  );
  const served = Object.assign(Promise.resolve(), { status: "fulfilled", value: undefined });
  const html = await new Response(await renderToReadableStream(pageOf(served))).text();
  document.documentElement.innerHTML = html.slice(html.indexOf("<head>"), html.lastIndexOf("</html>"));
  const errors: string[] = [];
  await act(async () => {
    root = hydrateRoot(document, pageOf(promise), { onRecoverableError: (error) => errors.push(String(error)) });
  });
  return {
    host: document.getElementById("late"),
    errors,
    arrive: () =>
      act(async () => {
        resolve();
        await promise;
      }),
  };
};

describe("Portal into a part whose code is still away", () => {
  const parts: Record<string, (code: ReactNode) => ReactNode> = {
    after: (code) => (
      <>
        {code}
        <div id="late" />
      </>
    ),
    before: (code) => (
      <>
        <div id="late" />
        {code}
      </>
    ),
  };
  for (const [where, partOf] of Object.entries(parts))
    test(`waits, and the server's HTML stays, with the host ${where} the piece that waits`, async () => {
      const { host, errors, arrive } = await open(partOf);
      await wait(400);
      expect(host?.innerHTML).toBe("");
      await arrive();
      await wait(1_000);

      expect(errors).toEqual([]);
      expect(document.getElementById("late")).toBe(host);
      expect(host?.innerHTML).toBe(shown);
    });

  test("fills the host after some seconds all the same, and has the part tried a few times only", async () => {
    let triedNum = 0;
    const Rows = () => {
      triedNum += 1;
      return <p>rows</p>;
    };
    const { host } = await open((code) => (
      <>
        <Rows />
        {code}
        <div id="late" />
      </>
    ));
    triedNum = 0;
    await wait(4_000);
    expect(host?.innerHTML).toBe("");
    expect(triedNum).toBeLessThan(10);
    await wait(2_000);
    expect(host?.innerHTML).toBe(shown);
  });
});
