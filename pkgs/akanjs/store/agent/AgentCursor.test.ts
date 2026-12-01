import "../../test/registerDom";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { AgentCursor } from "./AgentCursor";
import { ScreenFlash } from "./ScreenFlash";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const cursors = () => document.querySelectorAll(`.${AgentCursor.className}`);

describe("AgentCursor", () => {
  let target: HTMLElement;
  const stubs: { mockRestore: () => void }[] = [];

  beforeEach(() => {
    document.body.innerHTML = `<button id="save">Save</button>`;
    target = document.getElementById("save") as HTMLElement;
    stubs.push(
      spyOn(ScreenFlash, "onTop").mockImplementation(() => true),
      spyOn(ScreenFlash, "whenStill").mockImplementation((_target, done) => done()),
    );
  });

  afterEach(() => {
    for (const stub of stubs.splice(0)) stub.mockRestore();
  });

  test("a pointer shown again before a hide settles is still removed when the turn ends", async () => {
    AgentCursor.hold();
    await AgentCursor.press(target);
    AgentCursor.think();
    AgentCursor.hide();
    await AgentCursor.press(target);
    await wait(20);
    AgentCursor.think();
    await wait(450);
    expect(cursors().length).toBe(1);
    AgentCursor.release();
    await wait(450);
    expect(cursors().length).toBe(1);
    await wait(6100);
    expect(cursors().length).toBe(0);
  }, 12000);

  test("a first press travels in from off the control, and the drift to the waiting spot holds until it has landed", async () => {
    AgentCursor.hold();
    const pressing = AgentCursor.press(target);
    const pointer = cursors()[0] as HTMLElement;
    expect(Number.parseInt(pointer.style.getPropertyValue("--akan-agent-travel"), 10)).toBeGreaterThanOrEqual(
      AgentCursor.travelMs,
    );
    AgentCursor.think();
    expect(pointer.classList.contains(AgentCursor.thinkingClass)).toBe(false);
    await pressing;
    expect(pointer.classList.contains(`${AgentCursor.className}-tap`)).toBe(true);
    await wait(500);
    expect(pointer.classList.contains(AgentCursor.thinkingClass)).toBe(true);
    AgentCursor.release();
    await wait(6500);
    expect(cursors().length).toBe(0);
  }, 12000);
});
