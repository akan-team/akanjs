import { describe, expect, mock, test } from "bun:test";
import { configureTestEnv } from "akanjs/test";
import type { ExcalidrawModule } from "./excalidrawNode.util";

configureTestEnv();
const { renderPreview } = await import("./excalidrawNode.util");

const canvasOf = (toDataURL: () => string) => ({ width: 400, height: 200, toDataURL });
const scene = { elements: [{ id: "a" }], files: { f1: { url: "https://elsewhere.invalid/a.png" } } };

describe("renderPreview", () => {
  test("draws on a canvas and keeps the drawing's own size, never asking for the SVG the script policy refuses", async () => {
    const exportToSvg = mock(async () => {
      throw new Error("refused by script-src");
    });
    const exportToCanvas = mock(async () => canvasOf(() => "data:image/png;base64,AA"));
    const module = { exportToSvg, exportToCanvas } as unknown as ExcalidrawModule;
    const preview = decodeURIComponent((await renderPreview(module, scene)) ?? "");

    expect(exportToSvg).not.toHaveBeenCalled();
    expect(preview).toStartWith("data:image/svg+xml");
    expect(preview).toContain('width="200" height="100"');
    expect(preview).toContain('href="data:image/png;base64,AA"');
  });

  test("is drawn without an image whose origin the canvas may not read", async () => {
    const files: unknown[] = [];
    const exportToCanvas = async (options: { files: unknown }) => {
      files.push(options.files);
      return canvasOf(() => {
        if (options.files) throw new Error("tainted");
        return "data:image/png;base64,BB";
      });
    };
    const preview = await renderPreview({ exportToCanvas } as unknown as ExcalidrawModule, scene);

    expect(files).toEqual([scene.files, null]);
    expect(decodeURIComponent(preview ?? "")).toContain("BB");
  });
});
