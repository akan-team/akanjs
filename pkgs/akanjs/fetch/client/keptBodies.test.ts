import { afterEach, describe, expect, test } from "bun:test";
import { HttpClient } from "./httpClient";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const gatedClient = () => {
  const sent: { init: RequestInit; answer: () => void; fail: () => void }[] = [];
  globalThis.fetch = ((_url: string, init: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      sent.push({
        init,
        answer: () => resolve(Response.json({ ok: true })),
        fail: () => reject(new TypeError("Failed to fetch")),
      });
    })) as unknown as typeof fetch;
  return { sent, client: new HttpClient("https://api.example") };
};
const note = (kilobytes: number) => ({ text: "x".repeat(kilobytes * 1024) });

describe("a mutation that says `keepalive`", () => {
  test("is marked for the browser to go on with, and no other call is", async () => {
    const { sent, client } = gatedClient();
    const calls = [
      client.post("/draft/saveDraft", note(1), { keepalive: true }),
      client.send("DELETE", "/draft/dropDraft", {}, { keepalive: true }),
      client.post("/draft/saveDraft", note(1)),
      client.get("/draft/draftList", { keepalive: true }),
    ];
    expect(sent.map(({ init }) => init.keepalive)).toEqual([true, true, undefined, undefined]);
    for (const { answer } of sent) answer();
    await Promise.all(calls);
  });

  test("goes as any other past the 64 KB a browser carries at once, and has the room back once one is over", async () => {
    const { sent, client } = gatedClient();
    const save = (kilobytes: number) => client.post("/draft/saveDraft", note(kilobytes), { keepalive: true });
    const first = save(40).catch(() => "failed");
    const second = save(40);
    const third = save(20);
    expect(sent.map(({ init }) => init.keepalive)).toEqual([true, undefined, true]);
    sent[0]?.fail();
    expect(await first).toBe("failed");
    const fourth = save(40);
    expect(sent[3]?.init.keepalive).toBe(true);
    for (const { answer } of sent) answer();
    await Promise.all([second, third, fourth]);
  });

  test("counts bytes, not letters, and leaves out a body with a file", async () => {
    const { sent, client } = gatedClient();
    const form = new FormData();
    form.append("file", new File(["photo"], "photo.png"));
    const calls = [
      client.post("/draft/saveDraft", { text: "가".repeat(30 * 1024) }, { keepalive: true }),
      client.post("/draft/addFile", form, { keepalive: true }),
    ];
    expect(sent.map(({ init }) => init.keepalive)).toEqual([undefined, undefined]);
    for (const { answer } of sent) answer();
    await Promise.all(calls);
  });
});
