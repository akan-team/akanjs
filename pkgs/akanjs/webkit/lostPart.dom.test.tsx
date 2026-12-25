import "../test/registerDom";
import { afterEach, beforeEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { act, Component, type ReactNode, type Ref } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToReadableStream } from "react-dom/server.browser";
import { watchChunkFetches } from "../client/goneChunk";
import { StreamBoundary } from "../ui/Load/StreamBoundary";
import { lazy } from "./lazy";
import { LazyPart } from "./lazyPart";
import { RouteLevelBoundary } from "./RouteLevelBoundary";

class Kept extends Component<{ children?: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  override render() {
    if (!this.state.failed) return this.props.children;
    return <button onClick={() => this.setState({ failed: false })}>again</button>;
  }
}

const origin = "http://localhost";
(window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(`${origin}/`);
const url = `${origin}/_akan/client/chunks/part.js`;
const lostFile = () => new TypeError(`Failed to fetch dynamically imported module: ${url}`);
const Body = ({ ref }: { ref?: Ref<HTMLParagraphElement> }) => <p ref={ref}>part</p>;

let root: Root | undefined;
let told: unknown[] = [];
const spies: { mockRestore: () => void }[] = [];

beforeEach(() => {
  document.body.replaceChildren();
  told = [];
  spies.push(spyOn(LazyPart, "tell").mockImplementation((error) => void told.push(error)));
  spies.push(spyOn(console, "error").mockImplementation(() => undefined));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  setSystemTime();
  for (const spy of spies.splice(0)) spy.mockRestore();
});

const answerWith = (status: number) =>
  spies.push(spyOn(globalThis, "fetch").mockImplementation((async () => new Response(null, { status })) as never));
/** A part whose file is lost until `isBack`. */
const lostPart = (option?: Parameters<typeof lazy>[1]) => {
  const file = { tries: 0, isBack: false, error: lostFile as () => unknown };
  const Part = lazy(async () => {
    file.tries += 1;
    if (!file.isBack) throw file.error();
    return { default: Body };
  }, option);
  return { file, Part };
};
const draw = async (node: ReactNode) => {
  const box = document.body.appendChild(document.createElement("div"));
  await act(async () => {
    root = createRoot(box);
    root.render(
      <>
        <input />
        {node}
      </>,
    );
  });
  box.getElementsByTagName("input")[0].value = "typed before";
  return box;
};
const typedIn = (box: HTMLElement) => box.getElementsByTagName("input")[0]?.value;
const again = async (box: HTMLElement) => await act(async () => box.querySelector("button")?.click());
/** What a phone says as it gets its line back; the part asks at once then. */
const lineIsBack = async () =>
  await act(async () => {
    window.dispatchEvent(new Event("online"));
    await Bun.sleep(5);
  });

describe("a lazy piece whose script was lost", () => {
  test("keeps its place under no boundary, whatever way it is drawn, and is drawn there once the line is back", async () => {
    answerWith(200);
    const loading = () => <i>loading</i>;
    for (const option of [{ loading }, { suspense: true, loading }, { ssr: false, loading }]) {
      const { file, Part } = lostPart(option);
      let held: HTMLElement | null = null;
      const box = await draw(<Part ref={(element) => void (held = element)} />);
      expect([box.textContent, file.tries], JSON.stringify(option)).toEqual(["loading", 1]);

      await lineIsBack();
      expect([box.textContent, file.tries]).toEqual(["loading", 2]);
      file.isBack = true;
      await lineIsBack();
      expect([box.textContent, file.tries, typedIn(box)]).toEqual(["part", 3, "typed before"]);
      expect(held === box.querySelector("p")).toBe(true);
      await act(async () => root?.unmount());
    }
    expect(told.map(String)).toEqual([1, 2, 3].map(() => String(lostFile())));
  });

  test("goes to an app's boundary each time, which draws it anew by itself, and what was typed beside it stays", async () => {
    for (const option of [undefined, { suspense: true }, { ssr: false }]) {
      const { file, Part } = lostPart(option);
      const box = await draw(
        <Kept>
          <Part />
        </Kept>,
      );
      expect([box.textContent, file.tries], JSON.stringify(option)).toEqual(["again", 1]);

      setSystemTime(new Date(Date.now() + 5_000));
      await again(box);
      expect([box.textContent, file.tries], JSON.stringify(option)).toEqual(["again", 2]);
      file.isBack = true;
      setSystemTime(new Date(Date.now() + 5_000));
      await again(box);
      expect([box.textContent, file.tries, typedIn(box)]).toEqual(["part", 3, "typed before"]);
      await act(async () => root?.unmount());
    }
    expect(told).toEqual([]);
  });

  test("keeps its place where only the framework would take the error, and passes a boundary that hands it on", async () => {
    answerWith(200);
    const { Part } = lostPart({ loading: () => <i>loading</i> });
    const inStream = (error?: ReactNode) => (
      <StreamBoundary resetKey="one" error={error}>
        <Part />
      </StreamBoundary>
    );
    expect((await draw(inStream())).textContent).toBe("loading");
    await act(async () => root?.unmount());
    expect((await draw(inStream("the app's own words"))).textContent).toBe("the app's own words");
    await act(async () => root?.unmount());

    const inLevel = (
      <RouteLevelBoundary>
        <Part />
      </RouteLevelBoundary>
    );
    expect((await draw(inLevel)).textContent).toBe("loading");
    await act(async () => root?.unmount());
    expect((await draw(<Kept>{inLevel}</Kept>)).textContent).toBe("again");
  });

  test("the server's HTML stays until the part is there", async () => {
    answerWith(200);
    const Served = lazy(async () => ({ default: Body }), { suspense: true });
    const box = document.body.appendChild(document.createElement("div"));
    const stream = await renderToReadableStream(<Served />);
    await stream.allReady;
    box.innerHTML = await new Response(stream).text();
    const served = box.querySelector("p");
    const { file, Part } = lostPart({ suspense: true, loading: () => <i>loading</i> });
    const recovered: unknown[] = [];
    await act(async () => {
      root = hydrateRoot(box, <Part />, { onRecoverableError: (error) => recovered.push(error) });
      await Bun.sleep(5);
    });
    expect(box.textContent).toBe("part");

    file.isBack = true;
    await lineIsBack();
    expect([box.querySelector("p") === served, recovered, file.tries]).toEqual([true, [], 2]);
  });

  test("a script a deploy took is told to the page and not asked for again", async () => {
    answerWith(404);
    const { file, Part } = lostPart();
    const box = await draw(<Part />);
    for (let i = 0; i < 3; i++) await lineIsBack();

    expect([file.tries, told.length, typedIn(box)]).toEqual([1, 1, "typed before"]);
  });

  test("a part that is drawn nowhere any more is not asked for, and is when it is drawn again", async () => {
    answerWith(200);
    const { file, Part } = lostPart();
    await draw(<Part />);
    await act(async () => root?.unmount());
    await lineIsBack();
    expect([file.tries, told.length]).toEqual([1, 1]);

    file.isBack = true;
    setSystemTime(new Date(Date.now() + 5_000));
    expect((await draw(<Part />)).textContent).toBe("part");
  });

  test("an error that is no lost script goes up, the first time or once the file is there", async () => {
    answerWith(200);
    const { file, Part } = lostPart();
    file.error = () => new Error("broken");
    expect(await draw(<Part />).catch(String)).toBe("Error: broken");

    const later = lostPart();
    await draw(<later.Part />);
    later.file.error = () => new Error("broken later");
    expect(await lineIsBack().catch(String)).toBe("Error: broken later");
  });

  test("a file asked for ahead and lost is asked for once as something else, which has WebKit forget it", async () => {
    const asked: string[] = [];
    const lost = async (input: string | URL | Request) => {
      asked.push(String(input));
      throw new TypeError("Load failed");
    };
    spies.push(spyOn(globalThis, "fetch").mockImplementation(lost as unknown as typeof fetch));
    watchChunkFetches();
    const link = Object.assign(document.createElement("link"), { rel: "modulepreload", href: "/_akan/client/part.js" });
    const image = document.createElement("img");
    document.body.append(link, image);
    for (const element of [link, image]) element.dispatchEvent(new Event("error"));

    expect(asked).toEqual([link.href]);
  });
});
