import "../test/registerDom";
import { beforeAll, expect, test } from "bun:test";
import { act, type ReactNode, Suspense, useLayoutEffect } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToReadableStream } from "react-dom/server.edge";
import { l, setTestEnv } from "./testHelpers.fixture";

const overlays: Record<string, ReactNode> = {};

beforeAll(async () => {
  setTestEnv("overlayearlytest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), fetch: {} } as never);
  const { Dropdown } = await import("./Dropdown");
  const { Popconfirm } = await import("./Popconfirm");
  const { Select } = await import("./Select");
  const { Tooltip } = await import("./Tooltip");
  overlays.listbox = (
    <Select
      aria-label="size"
      value="a"
      options={[
        { label: "a", value: "a" },
        { label: "b", value: "b" },
      ]}
      onChange={() => undefined}
    />
  );
  overlays.menu = <Dropdown value="more" content={<li>one</li>} />;
  overlays.dialog = (
    <Popconfirm title="Remove it?">
      <button type="button">Remove</button>
    </Popconfirm>
  );
  overlays.tooltip = (
    <Tooltip content="Copy id">
      <button type="button">copy</button>
    </Tooltip>
  );
});

//? A press made before the page was alive is handed over as it is drawn, ahead of the effects that tell where to portal.
const Early = () => {
  useLayoutEffect(() => {
    const trigger = document.querySelector<HTMLElement>('[role="combobox"], button');
    trigger?.focus();
    trigger?.click();
  }, []);
  return null;
};

const panelSelectors = {
  listbox: '[role="listbox"]',
  menu: "body > ul",
  dialog: '[role="dialog"]',
  tooltip: '[role="tooltip"]',
};
test.each(Object.entries(panelSelectors))("a %s opened as its page comes alive is shown", async (name, selector) => {
  const page = (
    <Suspense>
      {overlays[name]}
      <Early />
    </Suspense>
  );
  const container = document.body.appendChild(document.createElement("div"));
  container.innerHTML = await new Response(await renderToReadableStream(page)).text();
  const root = await act(async () => hydrateRoot(container, page));
  const visibility = document.querySelector<HTMLElement>(selector)?.style.visibility;
  await act(async () => root.unmount());
  container.remove();
  expect(visibility).toBe("");
});
