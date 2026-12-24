import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";

interface Answer {
  id: string;
  status: string;
  progress: number;
}

const answers: (Answer | Error)[] = [];
let asked = 0;

beforeAll(() => {
  mock.module("@libs/shared/client", () => ({
    Err: class extends Error {},
    fetch: {
      file: async () => {
        asked += 1;
        const answer = answers.shift() ?? new Error("base.error.networkError");
        if (answer instanceof Error) throw answer;
        return answer;
      },
    },
  }));
  mock.module("akanjs/common", () => ({ sleep: async () => undefined }));
});

afterEach(() => {
  answers.length = 0;
  asked = 0;
});

const uploading = { id: "f1", status: "uploading", progress: 40 };
const active = { id: "f1", status: "active", progress: 100 };
const photo = new File(["x"], "photo.png");

describe("addFileUntilActive", () => {
  test("an upload survives a status read that failed on the way", async () => {
    const { addFileUntilActive } = await import("./addFileUntilActive");
    answers.push(uploading, new Error("base.error.networkError"), uploading, active);
    expect((await addFileUntilActive(photo, async () => [uploading as never])).status).toBe("active");
    expect(asked).toBe(4);
  });

  test("a status that cannot be read time after time ends the wait with its own error", async () => {
    const { addFileUntilActive } = await import("./addFileUntilActive");
    await expect(addFileUntilActive(photo, async () => [uploading as never])).rejects.toThrow("networkError");
    expect(asked).toBe(5);
  });
});
