import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { getEnv } from "akanjs/base";
import { setServerOrigin } from "akanjs/client";
import { mount } from "akanjs/test/ui";

const asked: string[] = [];
const ask = (address: string) => {
  asked.push(address);
  return null;
};
mock.module("react-pdf", () => ({
  Document: ({ file }: { file: string }) => ask(file),
  Page: () => null,
  pdfjs: { GlobalWorkerOptions: {} },
}));
mock.module("react-lottie-player", () => ({ default: () => null }));
mock.module("react-easy-crop", () => ({ default: ({ image }: { image: string }) => ask(image) }));

const page = globalThis as typeof globalThis & { __AKAN_MOBILE_TARGET__?: object };
const hub = "https://hub.example";
const stored = "/api/localFile/getBlob/memo/file";
const home = { ...getEnv() };

/** The server a CSR page calls, which for a phone app is on another origin than the page. */
const serveFrom = (origin: string, apiPrefix = "/api") => {
  if (apiPrefix !== "/api") process.env.AKAN_PUBLIC_API_PREFIX = apiPrefix;
  Object.assign(getEnv(), { renderMode: "csr", serverHttpUri: `${origin}${apiPrefix}`, apiPrefix });
};

beforeEach(() => {
  spyOn(globalThis, "fetch").mockImplementation((async (address: string) => {
    ask(address);
    return Response.json({});
  }) as unknown as typeof fetch);
});
afterEach(async () => {
  if (page.__AKAN_MOBILE_TARGET__) await setServerOrigin(null);
  delete page.__AKAN_MOBILE_TARGET__;
  delete process.env.AKAN_PUBLIC_API_PREFIX;
  Object.assign(getEnv(), home);
  mock.restore();
});

const { CropImage } = await import("./CropImage");
const { Lottie } = await import("./Lottie");
const { PdfViewer } = await import("./PdfViewer");
const askedBy = {
  PdfViewer: (address: string) => <PdfViewer file={address} />,
  "PdfViewer isScroll": (address: string) => <PdfViewer file={address} isScroll />,
  Lottie: (address: string) => <Lottie path={address} />,
  CropImage: (address: string) => <CropImage src={address} />,
};
const askFor = async (address: string) => {
  const answers: Record<string, string[]> = {};
  for (const [name, draw] of Object.entries(askedBy)) {
    asked.length = 0;
    const screen = await mount(draw(address));
    await screen.waitFor(() => asked.length > 0);
    screen.unmount();
    answers[name] = [...new Set(asked)];
  }
  return answers;
};
const everyOneAsks = (address: string) => Object.fromEntries(Object.keys(askedBy).map((name) => [name, [address]]));

test("a web page on its own server asks for the short address", async () => {
  expect(await askFor(stored)).toEqual(everyOneAsks(stored));
  serveFrom(window.location.origin);
  expect(await askFor(stored)).toEqual(everyOneAsks(stored));
});

test("a native app asks its server, and the next one after it switched", async () => {
  page.__AKAN_MOBILE_TARGET__ = { name: "default", allowedServerOrigins: ["https://*.hub.example"] };
  serveFrom(hub);
  expect(await askFor(stored)).toEqual(everyOneAsks(`${hub}${stored}`));
  expect(await askFor("/files/bundled")).toEqual(everyOneAsks("/files/bundled"));

  await setServerOrigin("https://acme.hub.example");
  expect(await askFor(stored)).toEqual(everyOneAsks(`https://acme.hub.example${stored}`));
});

test("a file is asked for under the app's own API prefix, one stored before the app had it as well", async () => {
  const moved = "/backend/localFile/getBlob/memo/file";
  serveFrom(window.location.origin, "/backend");
  for (const address of [stored, moved]) expect(await askFor(address)).toEqual(everyOneAsks(moved));
  serveFrom(hub, "/backend");
  for (const address of [stored, moved]) expect(await askFor(address)).toEqual(everyOneAsks(`${hub}${moved}`));
});
