import "../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import { type CsrFrame, csrFrameOf } from "./csrFrame.fixture";

let { client, drawnWithin, mountFrame } = {} as CsrFrame;
const loadFrame = csrFrameOf((frame) => {
  ({ client, drawnWithin, mountFrame } = frame);
});
beforeAll(async () => await loadFrame());

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe("a page read again and again lets go of what it drew before", () => {
  test.each<[string, (time: number) => unknown]>([
    ["by a filter in its address", (time) => client.router.push(`/list?q=${time}`)],
    ["by a filter that replaces its address", (time) => client.router.replace(`/list?q=${time}`)],
    ["by a refresh", () => client.router.refresh()],
  ])("%s", async (_name, readAgain) => {
    const drawn: WeakRef<object>[] = [];
    const draw = async (_asked: unknown, search?: unknown) => {
      void search;
      await wait(5);
      const rows = { title: `read ${drawn.length}` };
      drawn.push(new WeakRef(rows));
      const Rows = () => <main>{rows.title}</main>;
      return <Rows />;
    };
    const { text } = mountFrame("/en/list", [{ segment: "list", search: "q", draw }] as never);
    await drawnWithin(100);
    for (let time = 1; time <= 30; time += 1) {
      await act(async () => void readAgain(time));
      await drawnWithin(50);
    }
    expect(text()).toBe(`read ${drawn.length - 1}`);
    for (let turn = 0; turn < 5; turn += 1) {
      await drawnWithin(25);
      Bun.gc(true);
    }
    expect(drawn.length).toBeGreaterThan(29);
    expect(drawn.filter((rows) => rows.deref()).length).toBeLessThan(6);
  });
});
