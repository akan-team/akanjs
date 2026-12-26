import { describe, expect, test } from "bun:test";
import { followedBody } from "./followedBody";

const mebibytes = (count: number) => {
  let sent = 0;
  const pull = (controller: ReadableStreamDefaultController<Uint8Array>) => {
    if (sent++ < count) controller.enqueue(new Uint8Array(1024 ** 2));
    else controller.close();
  };
  return new ReadableStream<Uint8Array>({ pull }, { highWaterMark: 0 });
};

const read = async (body: ReadableStream<Uint8Array>) => {
  let bytes = 0;
  for await (const part of body) bytes += part.byteLength;
  return bytes / 1024 ** 2;
};

describe("followedBody", () => {
  test("says once that it is over, with why it failed", async () => {
    const heard: unknown[] = [];
    expect(await read(followedBody(mebibytes(3), (failure) => heard.push(failure)))).toBe(3);
    expect(heard).toEqual([undefined]);

    const refusal = async (sentBytes: number) => (sentBytes >= 2 * 1024 ** 2 ? "enough" : null);
    const cut = followedBody(mebibytes(5), (failure) => heard.push(failure), { refusal });
    expect(await read(cut).catch(() => "cut")).toBe("cut");
    expect(heard).toEqual([undefined, { error: "enough" }]);
  });

  test("gives the memory of a part back as the next is asked for, and only where nobody else reads it", async () => {
    const partsOf = async (isOnlyServed: boolean) => {
      const parts: Uint8Array[] = [];
      for await (const part of followedBody(mebibytes(3), () => undefined, { isOnlyServed })) parts.push(part);
      return parts.map((part) => part.byteLength);
    };
    expect(await partsOf(true)).toEqual([0, 0, 0]);
    expect(await partsOf(false)).toEqual([1024 ** 2, 1024 ** 2, 1024 ** 2]);
  });

  test("sends every byte through Bun's server, to a caller who reads slowly too", async () => {
    const file = crypto.getRandomValues(new Uint8Array(65_536));
    const whole = new Uint8Array(12 * 1024 ** 2).map((_, idx) => (file[idx % 65_536] ?? 0) ^ (idx >> 16));
    const origin = Bun.serve({ port: 0, fetch: () => new Response(whole) });
    const relay = Bun.serve({
      port: 0,
      fetch: async () => {
        const { body } = await fetch(origin.url);
        return new Response(body && followedBody(body, () => undefined, { isOnlyServed: true }));
      },
    });
    const hashOf = async (pauseMs: number) => {
      const hash = new Bun.CryptoHasher("sha256");
      for await (const part of (await fetch(relay.url)).body ?? []) {
        hash.update(part);
        if (pauseMs) await Bun.sleep(pauseMs);
      }
      return hash.digest("hex");
    };
    try {
      const expected = Bun.CryptoHasher.hash("sha256", whole, "hex");
      const hashes = await Promise.all([0, 0, 0, 1, 1, 5].map(hashOf));
      expect(hashes).toEqual(hashes.map(() => expected));
    } finally {
      await Promise.all([relay.stop(true), origin.stop(true)]);
    }
  });
});
