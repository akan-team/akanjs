import { beforeAll, describe, expect, it, mock } from "bun:test";
import { configureTestEnv } from "akanjs/test";
import { renderToStaticMarkup } from "react-dom/server";

configureTestEnv();

describe("MediaFrame", () => {
  const node = { editable: true, isSelected: false, removeNode: () => undefined };
  let MediaFrame: (typeof import("./shared"))["MediaFrame"];

  beforeAll(async () => {
    const util = await import("./shared.util");
    void mock.module("./shared.util", () => ({ ...util, useMediaNode: () => node }));
    void mock.module("@libs/shared/client", () => ({ usePage: () => ({ l: (key: string) => key }) }));
    ({ MediaFrame } = await import("./shared"));
  });

  const handlesOf = (isSelected: boolean) => {
    node.isSelected = isSelected;
    const html = renderToStaticMarkup(
      <MediaFrame
        nodeKey="1"
        align="center"
        width={320}
        height={180}
        onSetAlign={() => undefined}
        onResize={() => undefined}
      >
        <img alt="" src="/a.png" />
      </MediaFrame>,
    );
    const classes = [...html.matchAll(/aria-label="shared\.editor-resize(?:Left|Right)" class="([^"]*)"/g)];
    return classes.map(([, names = ""]) => names.split(" "));
  };

  it("shows the handles of a picture once it is chosen, since a finger hovers over nothing", () => {
    expect(handlesOf(false).map((names) => names.includes("opacity-0"))).toEqual([true, true]);
    expect(handlesOf(true).map((names) => names.includes("opacity-0"))).toEqual([false, false]);
  });

  it("keeps a finger on a handle from scrolling the page", () => {
    for (const names of handlesOf(true)) expect(names).toContain("touch-none");
  });
});
