import "../test/registerDom";
import { describe, expect, test } from "bun:test";
import { act, type ReactNode, Suspense, use } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToReadableStream } from "react-dom/server.browser";
import { Portal } from "./Portal";
import { mount, waitFor } from "./testHelpers.fixture";

async function renderToText(node: ReactNode): Promise<string> {
  return new Response(await renderToReadableStream(node)).text();
}

describe("Portal", () => {
  test("draws nothing on the server", async () => {
    await expect(renderToText(<Portal id="slot">{"content"}</Portal>)).resolves.toBe("");
  });

  test("fills the host once mounted, and empties it when unmounted", () => {
    const host = document.createElement("div");
    host.id = "slot";
    document.body.appendChild(host);
    const { container, unmount } = mount(
      <Portal id="slot">
        <button type="button">Action</button>
      </Portal>,
    );

    expect(host.innerHTML).toBe('<button type="button">Action</button>');
    expect(container.innerHTML).toBe("");
    unmount();
    expect(host.innerHTML).toBe("");
    host.remove();
  });

  test("waits to fill a host of a part React has not taken over yet, whose HTML then stays", async () => {
    const LateHost = ({ ready }: { ready: Promise<void> }) => {
      use(ready);
      return <div id="late" />;
    };
    const pageOf = (ready: Promise<void>) => (
      <main>
        <Portal id="late">
          <button type="button">Action</button>
        </Portal>
        <Suspense fallback={null}>
          <LateHost ready={ready} />
        </Suspense>
      </main>
    );
    const container = document.createElement("div");
    document.body.appendChild(container);
    const served = Object.assign(Promise.resolve(), { status: "fulfilled", value: undefined });
    container.innerHTML = await renderToText(pageOf(served));
    const host = container.querySelector("#late");
    const { promise: arrival, resolve: arrive } = Promise.withResolvers<void>();
    const errors: string[] = [];
    let root: ReturnType<typeof hydrateRoot> | null = null;
    await act(async () => {
      root = hydrateRoot(container, pageOf(arrival), { onRecoverableError: (error) => errors.push(String(error)) });
    });

    const heldNum = host?.childElementCount;
    await act(async () => {
      arrive();
      await arrival;
    });
    expect(errors).toEqual([]);
    expect(heldNum).toBe(0);
    await waitFor(() => !!document.querySelector("#late button"));
    expect(container.querySelector("#late")).toBe(host);
    act(() => root?.unmount());
    container.remove();
  });

  test("leaves a host alone while its part still waits in the hidden element it came in", async () => {
    const arriving = document.createElement("div");
    arriving.id = "S:0";
    arriving.hidden = true;
    arriving.innerHTML = '<div id="staged"></div>';
    document.body.appendChild(arriving);
    const host = arriving.firstElementChild as HTMLElement;
    const { unmount } = mount(<Portal id="staged">{"content"}</Portal>);

    expect(host.innerHTML).toBe("");
    document.body.replaceChild(host, arriving);
    await waitFor(() => host.innerHTML === "content");
    unmount();
    host.remove();
  });
});
