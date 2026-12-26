import { fileBlob, platform } from "@akanjs/native/core";
import { externalView } from "@akanjs/native/plugins/external-view";

const assert = (ok: boolean, message: string) => {
  if (!ok) throw new Error(message);
};

/** The discard port: nothing listens there, so the check needs no server. */
const NOBODY = "http://localhost:9";

export async function checkExternalView(): Promise<string> {
  if (!externalView.isSupported("open")) return "UNSUPPORTED";
  const bounds = { x: 0, y: 0, width: 40, height: 30 };
  await externalView.open({ id: "selftest", url: `${NOBODY}/`, allowOrigins: [NOBODY], bounds });
  try {
    const open = await externalView.list();
    assert(
      open.length === 1 && open[0]?.id === "selftest",
      `the page's own calls with a view open: ${JSON.stringify(open)}`,
    );
    if (platform !== "macos") return "open, list, close";
    const picture = await externalView.capture({ id: "selftest" });
    const { width = 0, height = 0 } = picture;
    const bytes = new Uint8Array(await (await fileBlob(picture)).arrayBuffer());
    assert(String.fromCharCode(...bytes.slice(1, 4)) === "PNG", `no PNG: ${bytes.slice(0, 8)}`);
    assert(width >= 40 && width * 3 === height * 4, `${width}x${height}`);
    return `captured ${width}x${height}`;
  } finally {
    await externalView.close({ id: "selftest" });
  }
}
