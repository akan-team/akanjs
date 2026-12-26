import { expect, test } from "bun:test";
import { sampleOf } from "akanjs/test";
import { mount } from "akanjs/test/ui";
import * as cnst from "../cnst";
import { fetch } from "../useClient";
import * as Memo from "./Memo.Zone";

test("a list draws the memos its slice answers, each a link to its own page", async () => {
  const memo = Object.assign(sampleOf(cnst.LightMemo), { id: "0123456789abcdef01234567", name: "Rent" });
  const screen = await mount(<Memo.Card init={fetch.initMemoInPublic().memoInitInPublic} />, {
    answers: { memoListInPublic: [memo], memoInsightInPublic: { count: 1 } },
  });

  expect(screen.byRole("link", /Rent/).getAttribute("href")).toBe(`/en/memo/${memo.id}`);
  expect(screen.calls("memoListInPublic")).toHaveLength(1);
});
