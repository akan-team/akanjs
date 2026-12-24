import { describe, expect, test } from "bun:test";
import { brotliDecompressSync } from "node:zlib";
import { PackedChunk } from "../shared/packedChunk";
import { RscRenderChannel } from "./rscRenderChannel";

interface Posted {
  type: string;
  requestId?: string;
  data?: Uint8Array;
  packed?: boolean;
  encoding?: string;
  status?: number;
}

const flight = new TextEncoder().encode(`1:["$","p",null,{"className":"text-sm","children":"a row"}]\n`.repeat(800));
const openChannel = () => {
  const posted: Posted[] = [];
  const channel = new RscRenderChannel((message) => posted.push(message as Posted));
  const ended = async (requestId: string) => {
    while (!posted.some((message) => message.type === "end" && message.requestId === requestId)) await Bun.sleep(1);
  };
  return { posted, channel, ended };
};

describe("RscRenderChannel", () => {
  test("an encoded render names its encoding, and its end is told after its last byte", async () => {
    const { posted, channel, ended } = openChannel();
    channel.encode("a", "br");
    channel.send({ type: "meta", requestId: "a", status: 200 });
    channel.send({ type: "chunk", requestId: "a", data: flight });
    channel.send({ type: "chunk", requestId: "a", data: flight });
    channel.send({ type: "end", requestId: "a" });
    channel.send({ type: "chunk", requestId: "b", data: flight });
    channel.send({ type: "end", requestId: "b" });
    await ended("a");

    const ofA = posted.filter(({ requestId }) => requestId === "a");
    expect(ofA[0]).toEqual({ type: "meta", requestId: "a", status: 200, encoding: "br" });
    expect(ofA.at(-1)).toEqual({ type: "end", requestId: "a" });
    const body = brotliDecompressSync(Buffer.concat(ofA.flatMap(({ data }) => (data ? [data] : []))));
    expect(body.equals(Buffer.concat([flight, flight]))).toBe(true);
    //? Another page's end does not wait for this one's compressor.
    expect(posted.findIndex(({ type, requestId }) => type === "end" && requestId === "b")).toBeLessThan(
      posted.findIndex(({ type, requestId }) => type === "end" && requestId === "a"),
    );
  });

  test("a render given up sends nothing more", async () => {
    const { posted, channel, ended } = openChannel();
    channel.encode("a", "br");
    channel.send({ type: "chunk", requestId: "a", data: flight });
    channel.close("a");
    channel.encode("b", "br");
    channel.send({ type: "chunk", requestId: "b", data: flight });
    channel.send({ type: "end", requestId: "b" });
    await ended("b");
    expect(posted.filter(({ requestId }) => requestId === "a")).toEqual([]);
  });

  test("bytes the serving process reads itself come back as they were, and a small chunk leaves its buffer behind", () => {
    const { posted, channel } = openChannel();
    channel.send({ type: "chunk", requestId: "a", data: flight });
    channel.send({ type: "chunk", requestId: "a", data: flight.subarray(0, 60) });
    const [large, small] = posted.flatMap(({ data, packed }) => (data ? [{ data, packed }] : []));
    if (!large || !small) throw new Error("both chunks are sent");
    expect(large.data.buffer.byteLength).toBeLessThan(flight.byteLength / 10);
    expect(small.data.buffer.byteLength).toBe(60);
    expect(Buffer.from(PackedChunk.bytesOf(large)).equals(flight)).toBe(true);
    expect(Buffer.from(PackedChunk.bytesOf(small)).equals(flight.subarray(0, 60))).toBe(true);
  });
});
