import { describe, expect, test } from "bun:test";
import { Err } from "akanjs/common";
import type { ProtoFile } from "akanjs/constant";
import { sendPick } from "./uploadPick";

const pickOf = (count: number) => Array.from({ length: count }, (_, idx) => [new File(["a"], `${idx + 1}.jpg`)]);
const errOf = (key: string, statusCode: number) => new Err(key, undefined, { statusCode });
const tooLarge = (filename: string) => new Err("file.error.fileTooLarge", { filename }, { statusCode: 413 });

/** A server that answers file by file, in turn, with what `failureOf` has for its name. */
const sendTo = async (count: number, failureOf: (name: string) => Error | undefined, isWanted = () => true) => {
  const asked: string[] = [];
  const { files, failure } = await sendPick(pickOf(count), {
    isWanted,
    send: async ([file]) => {
      asked.push(file.name);
      await Bun.sleep(1);
      const error = failureOf(file.name);
      if (error) throw error;
      return [{ id: file.name } as ProtoFile];
    },
  });
  return { asked, arrived: files.map(({ id }) => id), failure };
};

describe("sendPick", () => {
  test("keeps three on their way and answers in the order of the pick", async () => {
    let [going, most] = [0, 0];
    const { files, failure } = await sendPick(pickOf(8), {
      isWanted: () => true,
      send: async ([file]) => {
        going += 1;
        most = Math.max(most, going);
        await Bun.sleep(10 - Number.parseInt(file.name, 10));
        going -= 1;
        return [{ id: file.name } as ProtoFile];
      },
    });
    expect(most).toBe(3);
    expect(files.map(({ id }) => id)).toEqual(pickOf(8).map(([{ name }]) => name));
    expect(failure).toBeUndefined();
  });

  test("sends on past one file the server refuses, and hands over its own words", async () => {
    const refusal = tooLarge("2.jpg");
    const { arrived, failure } = await sendTo(5, (name) => (name === "2.jpg" ? refusal : undefined));
    expect(arrived).toEqual(["1.jpg", "3.jpg", "4.jpg", "5.jpg"]);
    expect(failure).toBe(refusal);
  });

  test("names the one file that is missing where the framework's own refusal does not", async () => {
    const refusal = errOf("base.error.payloadTooLarge", 413);
    const { asked, arrived, failure } = await sendTo(5, (name) => (name === "2.jpg" ? refusal : undefined));
    expect(asked).toHaveLength(5);
    expect(arrived).toEqual(["1.jpg", "3.jpg", "4.jpg", "5.jpg"]);
    expect(failure).toMatchObject({
      error: "base.error.filesLeftOut",
      data: { arrived: 4, total: 5, names: "2.jpg" },
    });
  });

  test("names every file where more than one is missing, up to three", async () => {
    const two = await sendTo(5, (name) => (["2.jpg", "5.jpg"].includes(name) ? tooLarge(name) : undefined));
    expect(two.failure).toMatchObject({ data: { arrived: 3, total: 5, names: "2.jpg, 5.jpg" } });
    const many = await sendTo(5, (name) => (name === "1.jpg" ? undefined : tooLarge(name)));
    expect(many.failure).toMatchObject({ data: { arrived: 1, total: 5, names: "2.jpg, 3.jpg, 4.jpg, …" } });
  });

  for (const [what, key, statusCode] of [
    ["the line is lost", "base.error.serverUnreachable", 503],
    ["the budget is spent", "base.error.tooManyRequests", 429],
    ["the session has ended", "base.error.unauthorized", 401],
    ["the server fails", "base.error.requestFailed", 500],
  ] as const)
    test(`asks for no further file once ${what}`, async () => {
      const { asked, arrived, failure } = await sendTo(9, (name) =>
        Number.parseInt(name, 10) > 3 ? errOf(key, statusCode) : undefined,
      );
      expect(asked).toHaveLength(6);
      expect(arrived).toEqual(["1.jpg", "2.jpg", "3.jpg"]);
      expect(failure).toMatchObject({ error: "base.error.filesLeftOut", data: { arrived: 3, total: 9 } });
    });

  test("where nothing arrived, the failure is the first one itself", async () => {
    const { arrived, failure } = await sendTo(4, () => errOf("base.error.serverUnreachable", 503));
    expect(arrived).toEqual([]);
    expect(failure).toMatchObject({ error: "base.error.serverUnreachable" });
  });
});
