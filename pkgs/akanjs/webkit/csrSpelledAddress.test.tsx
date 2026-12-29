import "../test/registerDom";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act, useContext } from "react";
import { VisitorMove } from "../client/visitorMove";
import { type CsrFrame, csrFrameOf } from "./csrFrame.fixture";
import { WalkHistory } from "./walkHistory.fixture";

let { client, elapse, mountFrame, close } = {} as CsrFrame;
let history: WalkHistory;
beforeAll(
  csrFrameOf((frame) => {
    ({ client, elapse, mountFrame, close } = frame);
    history = new WalkHistory();
  }),
);
afterAll(() => history.restore());
beforeEach(() => void window.dispatchEvent(new Event("pointerdown")));

const press = (move: () => unknown) => act(async () => VisitorMove.make(() => void move()));
const pass = async (ms: number) => {
  for (let waited = 0; waited < ms; waited += 10) await elapse(10);
};
const Slug = () => {
  const { location } = useContext(client.pathContext as never) as { location: { params: { slug: string } } };
  return <main>{location.params.slug}</main>;
};
const screensOf = (cache: boolean) => [
  { segment: "list" },
  { segment: "other" },
  { segment: ":slug", cache, draw: () => <Slug /> },
];
const openOn = async (cache: boolean) => {
  history.open("/en/list");
  const frame = mountFrame("/en/list", screensOf(cache));
  await pass(100);
  return frame;
};
const visit = async (...pages: string[]) => {
  for (const page of pages) {
    await press(() => client.router.push(page));
    await pass(600);
  }
};
const reload = async (cache: boolean) => {
  const kept = sessionStorage.getItem("akan.csr.stack");
  await close();
  if (kept) sessionStorage.setItem("akan.csr.stack", kept);
  const { pathname, search } = window.location;
  const frame = mountFrame(`${pathname}${search}`, screensOf(cache));
  await pass(300);
  return frame;
};

describe("a reload keeps the way back", () => {
  const spellings = {
    "as before": ["/doc", "/doc"],
    "with a slash at the end": ["/doc", "/doc/"],
    "without the slash": ["/doc/", "/doc"],
    "in escapes": ["/한글", "/%ED%95%9C%EA%B8%80"],
    "in letters": ["/%ED%95%9C%EA%B8%80", "/한글"],
    "in letters both times": ["/한글", "/한글"],
  };
  for (const cache of [true, false])
    for (const [name, [first, second]] of Object.entries(spellings))
      test(`${cache ? "of a page its route keeps" : "of a page"}, visited again ${name}`, async () => {
        await openOn(cache);
        await visit(first, "/other", second);
        const frame = await reload(cache);
        await press(() => client.router.back());
        await pass(600);
        expect([frame.text(), window.location.pathname]).toEqual(["other", "/en/other"]);
      });
});

describe("an escape written as letters is another page", () => {
  const pairs = { slash: ["a%2Fb", "a%252Fb"], colon: ["a%3Ab", "a%253Ab"], plus: ["a%2Bb", "a%252Bb"] };
  for (const cache of [false, true])
    for (const [name, [first, second]] of Object.entries(pairs)) {
      const kind = `${name}, ${cache ? "of a route that keeps its page" : "of a plain route"}`;
      test(`pushed from the other: ${kind}`, async () => {
        const frame = await openOn(cache);
        await visit(`/${first}`, `/${second}`);
        await press(() => client.router.back());
        await pass(600);
        expect(frame.text()).toBe(decodeURIComponent(first));
      });
      test(`visited after the other: ${kind}`, async () => {
        const frame = await openOn(cache);
        await visit(`/${first}`, "/other", `/${second}`);
        expect(frame.text()).toBe(decodeURIComponent(second));
      });
    }
});

test("a page of another route is a page of its own, though its address decodes to the same letters", async () => {
  history.open("/en/list");
  const frame = mountFrame("/en/list", [{ segment: "list" }, { segment: "doc" }, { segment: ":slug" }]);
  await pass(100);
  await visit("/doc", "/%64oc");
  expect([frame.text(), frame.stack().length]).toEqual([":slug", 3]);
});
