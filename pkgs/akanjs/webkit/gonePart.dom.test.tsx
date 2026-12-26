import "../test/registerDom";
import { afterEach, beforeEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { act, type ReactNode, Suspense } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToReadableStream } from "react-dom/server.browser";
import { goneChunkKeyOf } from "../client/goneChunk";
import type { AwaitedPart, PartNotices } from "../client/pageNotices";
import { waitFor } from "../ui/testHelpers.fixture";
import { lazy } from "./lazy";
import { LazyPart } from "./lazyPart";

const origin = "http://localhost";
(window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(`${origin}/`);
const lostFile = () => new TypeError(`Failed to fetch dynamically imported module: ${origin}/_akan/client/chunks/a.js`);
const Body = () => <p>part</p>;

const roots: Root[] = [];
const told: unknown[] = [];
const spies: { mockRestore: () => void }[] = [];
let status = 404;

beforeEach(() => {
  status = 404;
  document.body.replaceChildren();
  sessionStorage.clear();
  spies.push(
    spyOn(LazyPart, "tell").mockImplementation((error) => void told.push(error)),
    spyOn(console, "error").mockImplementation(() => undefined),
    spyOn(globalThis, "fetch").mockImplementation((async () => new Response(null, { status })) as never),
  );
});
afterEach(async () => {
  await act(async () => roots.splice(0).forEach((root) => void root.unmount()));
  globalThis.__AKAN_PART_NOTICES__ = undefined;
  setSystemTime();
  told.splice(0);
  for (const spy of spies.splice(0)) spy.mockRestore();
});

const lostPart = () => {
  const file = { isBack: false, error: lostFile as () => unknown };
  const load = async () => {
    if (!file.isBack) throw file.error();
    return { default: Body };
  };
  return { file, Part: lazy(load, { loading: () => <i>loading</i> }) };
};
const gonePart = () => {
  const { Part } = lostPart();
  return <Part />;
};
const boxOf = (html = "") => {
  const box = document.body.appendChild(document.createElement("div"));
  box.innerHTML = html;
  return box;
};
const draw = async (node: ReactNode) => {
  const box = boxOf();
  await act(async () => {
    const root = createRoot(box);
    roots.push(root);
    root.render(node);
  });
  return box;
};
const lineIsBack = async () =>
  await act(async () => {
    window.dispatchEvent(new Event("online"));
    await Bun.sleep(5);
  });
const noticesOf = (notices: Partial<PartNotices> = {}) => {
  const gone: PartNotices["gone"] = (part) => {
    part.missing = () => <b>gone</b>;
    part.redraw();
  };
  globalThis.__AKAN_PART_NOTICES__ = { add: () => undefined, gone, ...notices };
};

describe("a lazy piece whose file a deploy took", () => {
  test("keeps why it is gone for notices that come later, until its file is back", async () => {
    const { file, Part } = lostPart();
    await draw(<Part />);
    await waitFor(() => told.length === 1);
    const [part] = [...(globalThis.__AKAN_PART_NOTICES__ as unknown as Set<AwaitedPart>)];
    expect(part?.goneWith).toMatchObject({ isGone: true });

    status = 200;
    file.isBack = true;
    await lineIsBack();
    expect(part?.goneWith).toBeUndefined();
  });

  test("says so in its place once the page has stayed, and is drawn there if the file comes back", async () => {
    noticesOf();
    const { file, Part } = lostPart();
    const box = await draw(<Part />);
    await waitFor(() => box.textContent === "gone");

    status = 200;
    file.isBack = true;
    await lineIsBack();
    expect([box.textContent, told.length]).toEqual(["part", 1]);
  });

  test("goes on showing its `loading` while its file is only lost, and says so once it is gone after that", async () => {
    noticesOf();
    status = 503;
    const { Part } = lostPart();
    const box = await draw(<Part />);
    await waitFor(() => told.length === 1);
    expect(box.textContent).toBe("loading");
    status = 404;
    await lineIsBack();
    await waitFor(() => box.textContent === "gone");
    expect(told.length).toBe(2);
  });

  test("the page takes its word that the file is gone, whatever the next server says of it", async () => {
    await draw(gonePart());
    await waitFor(() => told.length === 1);
    status = 200;
    expect(await goneChunkKeyOf(told[0])).toBe(`import() ${lostFile().message}`);
    expect(await goneChunkKeyOf(lostFile())).toBeNull();
  });

  test("a page that keeps what was typed without asking is told of no file to load itself anew for", async () => {
    let isTyped = true;
    noticesOf({ gone: (_, error) => void (error.isGone = !isTyped) });
    await draw(gonePart());
    await waitFor(() => told.length === 1);
    expect(await goneChunkKeyOf(told[0])).toBeNull();

    isTyped = false;
    await draw(gonePart());
    await waitFor(() => told.length === 2);
    expect(await goneChunkKeyOf(told[1])).toBe(`import() ${lostFile().message}`);
  });

  test("a place that hydrates after the file was there but broken keeps the server's HTML while it is lost again", async () => {
    status = 503;
    const Served = lazy(async () => ({ default: Body }), { loading: () => <i>loading</i> });
    await Served.preload();
    const htmlOf = async () => {
      const stream = await renderToReadableStream(<Suspense>{<Served />}</Suspense>);
      await stream.allReady;
      return await new Response(stream).text();
    };
    const [first, second] = [boxOf(await htmlOf()), boxOf(await htmlOf())];
    const { file, Part } = lostPart();
    const recovered: unknown[] = [];
    const hydrate = async (box: HTMLElement) =>
      await act(async () => {
        const onRecoverableError = (error: unknown) => void recovered.push(error);
        roots.push(hydrateRoot(box, <Suspense>{<Part />}</Suspense>, { onRecoverableError }));
        await Bun.sleep(5);
      });
    await hydrate(first);
    status = 200;
    file.error = () => new Error("broken");
    await lineIsBack().catch(() => undefined);

    status = 503;
    file.error = lostFile;
    setSystemTime(new Date(Date.now() + 5_000));
    await act(async () => void (await Part.preload()));
    recovered.splice(0);
    await hydrate(second);
    expect([second.textContent, recovered]).toEqual(["part", []]);
  });
});
