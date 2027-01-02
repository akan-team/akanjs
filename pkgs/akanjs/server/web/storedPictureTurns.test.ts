import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { TestFolders } from "../../test/testFolders";
import { type AkanImageConfig, defaultAkanImageConfig } from "../imageConfig";
import type { HttpRoutes } from "../routeTypes";
import { ImageOptimizer } from "./imageOptimizer";
import { StoredFiles } from "./storedFiles";

const onePixelPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const endless = () => new Response(new ReadableStream({ pull: () => new Promise(() => undefined) }));

let root: string;
let avatar: string;
let photo: string;
/** The photo, made as large as a picture may be: what follows its last mark is read by nobody. */
let heavy: string;
let count = 0;

//? The framework's own route answers a stream, which names no length.
const streamed = (file: string) => new Response(Bun.file(file).stream());

const optimizerOf = (answers: Record<string, () => Response>, config: Partial<AkanImageConfig> = {}) => {
  const read = (req: Request) => answers[path.basename(new URL(req.url).pathname).split("-")[0] ?? ""]?.();
  const routes = { "localFile/getBlob/*": { GET: async (req: Request) => read(req) } } as unknown as HttpRoutes;
  count += 1;
  const optimizer = new ImageOptimizer({
    publicDir: path.join(root, "public"),
    cacheDir: path.join(root, `cache-${count}`),
    prodMode: true,
    config,
    storedFiles: StoredFiles.of(routes, (route) => `/api/${route}`),
  });
  const ask = (name: string, signal?: AbortSignal) => {
    const query = new URLSearchParams({ url: `/api/localFile/getBlob/${name}`, w: "640", q: "75" });
    const init = { headers: { accept: "image/webp" }, signal };
    return optimizer.handle(new Request(`http://app.test/_akan/image?${query}`, init));
  };
  return ask;
};
const statusWithin = async (answer: Promise<Response>, ms = 1_000) =>
  await Promise.race([answer.then(({ status }) => status), Bun.sleep(ms).then(() => "still waits")]);

describe("a stored picture beside others that take their time", () => {
  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "stored-picture-turns-"));
    [avatar, photo, heavy] = [path.join(root, "avatar"), path.join(root, "photo"), path.join(root, "heavy")];
    await Bun.write(avatar, await new Bun.Image(onePixelPng).resize(64).png().bytes());
    const jpeg = await new Bun.Image(onePixelPng).resize(4_000).jpeg({ quality: 90 }).bytes();
    await Bun.write(photo, jpeg);
    const { maxRemoteBytes } = defaultAkanImageConfig;
    await Bun.write(heavy, Buffer.concat([jpeg, Buffer.alloc(maxRemoteBytes - jpeg.length)]));
  });
  afterAll(() => TestFolders.remove(root));

  test("one shrunk before is answered while a gallery nobody opened yet is being shrunk", async () => {
    const ask = optimizerOf({ avatar: () => streamed(avatar), photo: () => streamed(photo) }, { maxConcurrency: 1 });
    await ask("avatar");
    const answered: string[] = [];
    const gallery = Array.from({ length: 40 }, (_, n) => ask(`photo-${n}`).then(() => answered.push("photo")));
    await ask("avatar").then(() => answered.push("avatar"));
    const ahead = answered.length - 1;
    await Promise.all(gallery);
    expect(ahead).toBeLessThan(10);
  });

  test("one is answered while eight others are read from a storage that stands still", async () => {
    const ask = optimizerOf({ avatar: () => streamed(avatar), endless });
    for (let n = 0; n < 8; n++) void ask(`endless-${n}`);
    expect(await statusWithin(ask("avatar"))).toBe(200);
  });

  test("one is answered once the callers of eight that stand still have left", async () => {
    const ask = optimizerOf({ avatar: () => streamed(avatar), endless });
    const leaving = new AbortController();
    for (let n = 0; n < 8; n++) void ask(`endless-${n}`, leaving.signal);
    await Bun.sleep(20);
    leaving.abort();
    expect(await statusWithin(ask("avatar"))).toBe(200);
  });

  test("one too large to work on is sent to the browser at once, and holds up no other", async () => {
    const large = () => new Response(Bun.file(photo), { headers: { "content-length": String(400 * 1024 * 1024) } });
    const ask = optimizerOf({ avatar: () => streamed(avatar), endless, large });
    void ask("endless-0");
    const asked = ask("large");
    expect([await statusWithin(asked), await statusWithin(ask("avatar"))]).toEqual([307, 200]);
  });

  describe("read again when its turn to be shrunk comes", () => {
    /** Answers the first read of each name with the picture, and what `again` says after it. */
    const readThen = (picture: string, again: () => Response) => {
      let reads = 0;
      return () => (++reads === 1 ? streamed(picture) : again());
    };
    const inTurn = { maxConcurrency: 1, fetchTimeoutMs: 100 };

    test("three of the largest size are in memory at once where one is shrunk, and many small ones", async () => {
      const toBuffer = Bun.Image.prototype.toBuffer;
      const mostOf = async (picture: string) => {
        let [held, most] = [0, 0];
        const again = () => {
          most = Math.max(most, ++held);
          return streamed(picture);
        };
        const names = Array.from({ length: 8 }, (_, n) => `picture${n}`);
        const pictures = Object.fromEntries(names.map((name) => [name, readThen(picture, again)]));
        const ask = optimizerOf(pictures, { ...inTurn, fetchTimeoutMs: 5_000 });
        const shrunk = spyOn(Bun.Image.prototype, "toBuffer").mockImplementation(async function (this: Bun.Image) {
          return await toBuffer.call(this).finally(() => (held -= 1));
        });
        try {
          const answers = await Promise.all(names.map((name) => ask(name)));
          expect(new Set(answers.map(({ status }) => status))).toEqual(new Set([200]));
        } finally {
          shrunk.mockRestore();
        }
        return most;
      };
      expect(await mostOf(heavy)).toBe(3);
      expect(await mostOf(photo)).toBeGreaterThan(5);
    });

    test("another picture filed there meanwhile is not kept as the first", async () => {
      const ask = optimizerOf({ photo: readThen(photo, () => streamed(avatar)) }, inTurn);
      expect((await ask("photo")).status).toBe(307);
      const { width } = await new Bun.Image(await (await ask("photo")).bytes()).metadata();
      expect(width).toBe(64);
    });

    test("one gone meanwhile, or that stands still, leaves its turn to the next", async () => {
      const gone = readThen(heavy, () => new Response(null, { status: 404 }));
      const still = Object.fromEntries([1, 2, 3, 4].map((n) => [`still${n}`, readThen(heavy, endless)]));
      const ask = optimizerOf({ gone, ...still, photo: () => streamed(photo) }, { ...inTurn, fetchTimeoutMs: 500 });
      const before = [ask("gone"), ...Object.keys(still).map((name) => ask(name))];
      expect(await statusWithin(ask("photo"), 3_000)).toBe(200);
      expect((await Promise.all(before)).map(({ status }) => status)).toEqual([307, 307, 307, 307, 307]);
    });

    test("one whose first caller left is answered to another who asked for the same", async () => {
      const ask = optimizerOf({ photo: () => streamed(photo) }, inTurn);
      const leaving = new AbortController();
      void ask("photo", leaving.signal);
      const joined = ask("photo");
      setTimeout(() => leaving.abort(), 10);
      expect(await statusWithin(joined, 3_000)).toBe(200);
    });
  });

  test("one shrunk before is told by its bytes as they pass, not held until the last", async () => {
    const pieces: WeakRef<Uint8Array>[] = [];
    let most = 0;
    const large = () =>
      new Response(
        new ReadableStream({
          pull: (controller) => {
            Bun.gc(true);
            most = Math.max(most, pieces.filter((piece) => piece.deref()).length);
            if (pieces.length === 24) return controller.close();
            const piece = new Uint8Array(1024 * 1024).fill(pieces.length);
            pieces.push(new WeakRef(piece));
            controller.enqueue(piece);
          },
        }),
      );
    await optimizerOf({ large })("large");
    expect([pieces.length, most < 8]).toEqual([24, true]);
  }, 60_000);

  test("one whose storage stands still from the start is left to the browser", async () => {
    const ask = optimizerOf({ endless }, { fetchTimeoutMs: 100 });
    expect(await statusWithin(ask("endless"))).toBe(307);
  });
});
