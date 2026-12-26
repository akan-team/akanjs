import { describe, expect, test } from "bun:test";
import { sampleOf } from "akanjs/test";
import { mount } from "akanjs/test/ui";
import * as cnst from "../cnst";
import { Err } from "../dict";
import { st } from "../st";
import * as Memo from "./Memo.Util";

const memoId = "0123456789abcdef01234567";

describe("Memo.Util.Remove", () => {
  test("asks before it removes, in the language of the page", async () => {
    const screen = await mount(<Memo.Remove memoId={memoId} />, {
      lang: "ko",
      answers: { removeMemo: sampleOf(cnst.Memo) },
    });
    await screen.press(screen.byRole("button", "삭제"));
    expect(screen.calls("removeMemo")).toEqual([]);

    await screen.press(screen.byRole("button", "네, 메모 삭제를 진행합니다."));
    expect(screen.calls("removeMemo")).toEqual([[memoId]]);
  });
});

describe("Memo.Util.AttachImage", () => {
  const choose = async (answer: () => unknown) => {
    const screen = await mount(<Memo.AttachImage memoId={memoId} />, { answers: { attachMemoImage: answer } });
    const input = document.querySelector("input");
    Object.defineProperty(input, "files", { value: [new File(["png"], "rent.png", { type: "image/png" })] });
    input?.dispatchEvent(new Event("change", { bubbles: true }));
    await screen.settle();
    return screen;
  };

  test("shows the memo with the image that was chosen", async () => {
    await choose(() => Object.assign(sampleOf(cnst.Memo), { id: memoId, imageUrl: "/rent.png" }));
    expect(st.get().memo).toMatchObject({ id: memoId, imageUrl: "/rent.png" });
  });

  test("says why an image was refused", async () => {
    const screen = await choose(() => {
      throw new Err("memo.error.imageRejected");
    });
    expect(screen.messages()).toEqual(["Attach a PNG, JPEG, WebP or GIF image of at most 5 MB"]);
  });
});
