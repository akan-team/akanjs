import "../test/registerDom";
import { afterEach, beforeEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { act, Component, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { watchChunkFetches } from "../client/goneChunk";
import { lazy } from "./lazy";

class Kept extends Component<{ children?: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  override render() {
    if (!this.state.failed) return this.props.children;
    return <button onClick={() => this.setState({ failed: false })}>again</button>;
  }
}

let root: Root | undefined;
const spies: { mockRestore: () => void }[] = [];

beforeEach(() => {
  document.body.replaceChildren();
  spies.push(spyOn(console, "error").mockImplementation(() => undefined));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  setSystemTime();
  for (const spy of spies.splice(0)) spy.mockRestore();
});

const draw = async (node: ReactNode) => {
  const box = document.body.appendChild(document.createElement("div"));
  await act(async () => {
    root = createRoot(box);
    root.render(
      <>
        <input />
        <Kept>{node}</Kept>
      </>,
    );
  });
  return box;
};
const again = async (box: HTMLElement) => await act(async () => box.querySelector("button")?.click());

describe("a lazy piece whose script was lost", () => {
  test("is fetched again at the next try, whatever way it is drawn, and what was typed beside it stays", async () => {
    for (const option of [undefined, { suspense: true }, { ssr: false }]) {
      let tries = 0;
      const Part = lazy(async () => {
        if (++tries <= 2) throw new TypeError("Failed to fetch dynamically imported module: /part.js");
        return { default: () => <p>part</p> };
      }, option);
      const box = await draw(<Part />);
      const [field] = box.getElementsByTagName("input");
      field.value = "typed before";
      expect([box.textContent, tries], JSON.stringify(option)).toEqual(["again", 1]);

      for (const [shown, tried] of [
        ["again", 2],
        ["part", 3],
      ] as const) {
        setSystemTime(new Date(Date.now() + 5_000));
        await again(box);
        expect([box.textContent, tries], JSON.stringify(option)).toEqual([shown, tried]);
      }
      expect(box.getElementsByTagName("input")[0].value).toBe("typed before");
      await act(async () => root?.unmount());
    }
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
