import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { browserName, openBrowser } from "../../test/browserView.fixture";
import { drawnCode } from "./barcodePictures.fixture";

const ticket = "https://example.com/t/8K2P";
const [cameraWidth, cameraHeight, framesPerSecond] = [640, 480, 10];

//* What the camera sees, again and again: the code for two seconds, then nothing for three.
const cameraFile = path.join(await mkdtemp(path.join(os.tmpdir(), "akan-scanner-")), "camera.y4m");
const code = await drawnCode("qr_code", ticket, 5);
const frameOf = (hasCode: boolean) => {
  const luma = new Uint8Array(cameraWidth * cameraHeight).fill(170);
  const [left, top] = [(cameraWidth - code.width) >> 1, (cameraHeight - code.height) >> 1];
  for (let y = 0; hasCode && y < code.height; y += 1)
    for (let x = 0; x < code.width; x += 1)
      luma[(top + y) * cameraWidth + left + x] = 16 + ((code.data[(y * code.width + x) * 4] ?? 255) * 219) / 255;
  return [Buffer.from("FRAME\n"), luma, new Uint8Array((cameraWidth * cameraHeight) / 2).fill(128)];
};
const frames = Array.from({ length: 5 * framesPerSecond }, (_, index) => frameOf(index < 2 * framesPerSecond));
const header = Buffer.from(`YUV4MPEG2 W${cameraWidth} H${cameraHeight} F${framesPerSecond}:1 Ip A1:1 C420jpeg\n`);
await Bun.write(cameraFile, Buffer.concat([header, ...frames.flat()]));

const built = await Bun.build({
  entrypoints: [path.join(import.meta.dir, "scanner.page.fixture.tsx")],
  target: "browser",
  format: "esm",
  splitting: true,
  minify: true,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
});
const files = new Map<string, Blob>();
for (const artifact of built.outputs) files.set(`/${path.basename(artifact.path)}`, artifact);
const entry = `/${path.basename(built.outputs.find((artifact) => artifact.kind === "entry-point")?.path ?? "")}`;
const publicEnv = {
  AKAN_PUBLIC_APP_NAME: "scanner",
  AKAN_PUBLIC_REPO_NAME: "scanner",
  AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
  AKAN_PUBLIC_ENV: "testing",
  AKAN_PUBLIC_OPERATION_MODE: "cloud",
};
//? Firefox's own stand-in for a camera shows no file, so there the page draws the same picture itself.
const cameraCode = browserName === "firefox" ? { ...code, data: Buffer.from(code.data).toString("base64") } : undefined;
//* What Tailwind compiles these classes to, for the ones the picture's place depends on.
const css = `body{margin:0}.relative{position:relative}.absolute{position:absolute}.fixed{position:fixed}.inset-0{inset:0}
.size-full{width:100%;height:100%}.object-cover{object-fit:cover}.overflow-hidden{overflow:hidden}`;
//* A page that may ask nobody but its own server: a decoder fetched from elsewhere fails here.
const policy =
  "default-src 'self' data:; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'";
const downloads: Record<string, number> = {};
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === "/") {
      const setup = `globalThis.process=${JSON.stringify({ env: publicEnv })};globalThis.cameraCode=${JSON.stringify(cameraCode)};addEventListener("error",(event)=>console.error(event.message));${searchParams.has("detector") ? "" : "delete globalThis.BarcodeDetector;"}`;
      return new Response(
        `<!doctype html><html lang="en"><head><style>${css}</style></head><body><script>${setup}</script><script type="module" src="${entry}"></script></body></html>`,
        { headers: { "content-type": "text/html", "content-security-policy": policy } },
      );
    }
    const file = files.get(pathname);
    if (file) downloads[pathname] = file.size;
    return file
      ? new Response(file, { headers: { "content-type": "text/javascript" } })
      : new Response("", { status: 404 });
  },
});

const errors: string[] = [];
const view = openBrowser({
  argv: [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    `--use-file-for-fake-video-capture=${cameraFile}`,
  ],
  preferences: { "media.navigator.permission.disabled": true, "media.navigator.streams.fake": true },
  width: 390,
  height: 700,
  console: (type: string, ...args: unknown[]) => {
    if (type === "error") errors.push(args.map(String).join(" "));
  },
});
const read = async (expression: string) => JSON.parse(await view.evaluate(`JSON.stringify(${expression} ?? null)`));
const until = async (expression: string, ms = 12_000) => {
  for (let waited = 0; waited < ms; waited += 50) {
    if (await read(`!!(${expression})`)) return true;
    await Bun.sleep(50);
  }
  return false;
};
const click = (selector: string) => view.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
const open = async (query = "") => {
  await view.navigate(`http://127.0.0.1:${server.port}/${query}`);
  await until("document.getElementById('toggle')");
};
const largest = () => Math.max(0, ...Object.values(downloads));

try {
  await open();
  const beforeScan = largest();
  await click("#toggle");
  const scanned = await until("scanState.scanned.length === 1");
  await Bun.sleep(1000);
  const whileHeld = (await read("scanState")).scanned;
  const again = await until("scanState.scanned.length === 2");
  const decoder = largest();
  const setVisibility = (state: string) =>
    view.evaluate(
      `(Object.defineProperty(document, "visibilityState", { value: "${state}", configurable: true }), document.dispatchEvent(new Event("visibilitychange")))`,
    );
  await setVisibility("hidden");
  await Bun.sleep(300);
  const whileHidden = (await read("scanState")).cameras;
  await setVisibility("visible");
  await until("scanState.cameras.at(-1) === 'live'");
  const shownAgain = (await read("scanState")).cameras;
  await click("#toggle");
  await Bun.sleep(300);
  const left = await read("scanState");

  await click("#scan");
  await until("scanState.answers.length === 1");
  await click("#scan");
  await until("document.querySelector('[role=dialog]')");
  const focused = await read("document.querySelector('[role=dialog]').contains(document.activeElement)");
  await view.press("Escape");
  await until("scanState.answers.length === 2");
  await Bun.sleep(300);
  const answered = await read("scanState");
  const dialogs = await read("document.querySelectorAll('[role=dialog]').length");

  const drawPicture = async (text: string) => {
    const { width, height, data } = await drawnCode("qr_code", text, 3);
    return `(() => { const canvas = document.createElement("canvas"); canvas.width = 3000; canvas.height = 2000;
      const pen = canvas.getContext("2d"); pen.fillStyle = "#ddd"; pen.fillRect(0, 0, 3000, 2000);
      pen.putImageData(new ImageData(Uint8ClampedArray.from(atob("${Buffer.from(data).toString("base64")}"), (c) => c.charCodeAt(0)), ${width}, ${height}), 2400, 1500);
      return canvas.toDataURL("image/png"); })()`;
  };
  const drawOnNothing = async (text: string, ink: number) => {
    const { width, height, data } = await drawnCode("qr_code", text);
    const pixels = Buffer.from(data.map((_, at) => (at % 4 === 3 ? 255 - (data[at - 1] ?? 0) : ink)));
    return `(() => { const canvas = document.createElement("canvas"); canvas.width = ${width}; canvas.height = ${height};
      canvas.getContext("2d").putImageData(new ImageData(Uint8ClampedArray.from(atob("${pixels.toString("base64")}"), (c) => c.charCodeAt(0)), ${width}, ${height}), 0, 0);
      return canvas.toDataURL("image/png"); })()`;
  };
  const readPicture = async (dataUrl: string) =>
    JSON.parse(await view.evaluate(`readPicture(${dataUrl}).then(JSON.stringify)`));
  const inPhoto = await readPicture(await drawPicture("small in a large photo"));
  const onNothing = [
    ...(await readPicture(await drawOnNothing("black on nothing", 0))),
    ...(await readPicture(await drawOnNothing("white on nothing", 255))),
  ];
  const noCode = await readPicture(`document.createElement("canvas").toDataURL("image/png")`);
  const noPicture = await readPicture(`"data:text/plain,hello"`);

  const refusals: Record<string, { denials: number; notice: string }> = {};
  for (const refusal of ["NotAllowedError", "NotFoundError", "NotReadableError"]) {
    await open(`?refusal=${refusal}`);
    await click("#toggle");
    await until("document.querySelector('[role=alert]')");
    refusals[refusal] = {
      denials: (await read("scanState")).denials,
      notice: await read("document.querySelector('[role=alert]')?.textContent"),
    };
  }

  await open("?detector");
  const hasDetector = await read("typeof BarcodeDetector === 'function'");
  await click("#toggle");
  const withDetector = await until("scanState.scanned.length === 1");
  const lamp = `void Object.assign(MediaStreamTrack.prototype, {
    getCapabilities: () => ({ torch: true }),
    applyConstraints: async ({ advanced }) => void (globalThis.lamp ??= []).push(advanced[0]),
  })`;
  await click("#toggle");
  await view.evaluate(lamp);
  await click("#toggle");
  await until("document.querySelector('[aria-pressed]')");
  await click("[aria-pressed]");
  await until("document.querySelector('[aria-pressed=true]')");
  const lit = await read("lamp");
  await click("#toggle");

  process.stdout.write(
    JSON.stringify({
      beforeScan,
      decoder,
      scanned,
      whileHeld,
      again,
      whileHidden,
      shownAgain,
      left,
      focused,
      answered,
      dialogs,
      inPhoto,
      onNothing,
      noCode,
      noPicture,
      refusals,
      hasDetector,
      withDetector,
      lit,
      errors,
    }),
  );
} finally {
  view.close();
  server.stop(true);
}
