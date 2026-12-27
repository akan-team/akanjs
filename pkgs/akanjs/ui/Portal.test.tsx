import "../test/registerDom";
import { describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server.browser";
import { pass, useFakeClock } from "../test/fakeClock.fixture";
import { Portal } from "./Portal";
import { mount } from "./testHelpers.fixture";

useFakeClock();

async function renderToText(node: ReactNode): Promise<string> {
  return new Response(await renderToReadableStream(node)).text();
}
const wait = (ms: number) => act(async () => void (await pass(ms)));
const place = (html: string) => {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  return document.body.appendChild(holder.firstElementChild as HTMLElement);
};
const button = <button type="button">Action</button>;
const shown = '<button type="button">Action</button>';

describe("Portal", () => {
  test("draws nothing on the server", async () => {
    await expect(renderToText(<Portal id="slot">{"content"}</Portal>)).resolves.toBe("");
  });

  test("fills the host once mounted, and empties it when unmounted", () => {
    const host = place('<div id="slot"></div>');
    const { container, unmount } = mount(<Portal id="slot">{button}</Portal>);

    expect(host.innerHTML).toBe(shown);
    expect(container.innerHTML).toBe("");
    unmount();
    expect(host.innerHTML).toBe("");
    host.remove();
  });

  test("leaves a host alone while its part still waits in the hidden element it came in", async () => {
    const arriving = place('<div id="S:0" hidden><div id="staged"></div></div>');
    const host = arriving.firstElementChild as HTMLElement;
    const { unmount } = mount(<Portal id="staged">{"content"}</Portal>);

    await wait(1_000);
    expect(host.innerHTML).toBe("");
    document.body.replaceChild(host, arriving);
    await wait(50);
    expect(host.innerHTML).toBe("content");
    unmount();
    host.remove();
  });

  test("takes an element of the app's own whose id begins like React's for no part on its way", () => {
    const own = place('<div id="S:own"><div hidden><div id="slot"></div></div></div>');
    const { unmount } = mount(<Portal id="slot">{"content"}</Portal>);

    expect(own.textContent).toBe("content");
    unmount();
    own.remove();
  });

  test("fills a host that comes a moment after it", async () => {
    const { unmount } = mount(<Portal id="next">{"content"}</Portal>);
    await wait(1_000);
    const host = place('<div id="next"></div>');
    await wait(50);
    expect(host.innerHTML).toBe("content");
    unmount();
    host.remove();
  });

  test("asks for its host without a word to the page's own listeners", () => {
    const host = place('<div id="slot"></div>');
    const heard: string[] = [];
    const hear = (event: Event) => heard.push(event.type);
    for (const element of [host, document.body, document]) element.addEventListener("dragend", hear);
    const { unmount } = mount(
      <div onDragEnd={() => heard.push("react")}>
        <div ref={(box) => void box?.appendChild(host)} />
        <Portal id="slot">{button}</Portal>
      </div>,
    );
    document.removeEventListener("dragend", hear);
    document.body.removeEventListener("dragend", hear);

    expect(host.innerHTML).toBe(shown);
    expect(heard).toEqual([]);
    unmount();
  });

  test("fills its host at once in an app that lets no dragend through", () => {
    const host = place('<div id="slot"></div>');
    const stop = (event: Event) => event.stopPropagation();
    window.addEventListener("dragend", stop, true);
    const { unmount } = mount(<Portal id="slot">{button}</Portal>);
    window.removeEventListener("dragend", stop, true);

    expect(host.innerHTML).toBe(shown);
    unmount();
    host.remove();
  });
});
