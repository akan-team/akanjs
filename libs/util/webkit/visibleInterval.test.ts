import { afterEach, beforeEach, describe, expect, it, jest } from "bun:test";
import { startVisibleInterval, type VisibleIntervalPage } from "./visibleInterval";

const pageOf = () => {
  const events = new EventTarget();
  const state = { visibility: "visible" as DocumentVisibilityState };
  const page = {
    get visibilityState() {
      return state.visibility;
    },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  } as VisibleIntervalPage;
  const show = (visibility: DocumentVisibilityState) => {
    state.visibility = visibility;
    events.dispatchEvent(new Event("visibilitychange"));
  };
  return { page, show };
};

describe("startVisibleInterval", () => {
  beforeEach(() => void jest.useFakeTimers());
  afterEach(() => void jest.useRealTimers());

  it("asks nothing while the page is hidden and once the moment it is looked at again", () => {
    const { page, show } = pageOf();
    const onTick = jest.fn();
    const stop = startVisibleInterval(onTick, 2000, page);
    jest.advanceTimersByTime(4000);
    expect(onTick).toHaveBeenCalledTimes(2);
    show("hidden");
    jest.advanceTimersByTime(60_000);
    expect(onTick).toHaveBeenCalledTimes(2);
    show("visible");
    expect(onTick).toHaveBeenCalledTimes(3);
    jest.advanceTimersByTime(2000);
    expect(onTick).toHaveBeenCalledTimes(4);
    stop();
    jest.advanceTimersByTime(10_000);
    expect(onTick).toHaveBeenCalledTimes(4);
  });

  it("asks nothing more for a glance away shorter than one turn", () => {
    const { page, show } = pageOf();
    const onTick = jest.fn();
    const stop = startVisibleInterval(onTick, 2000, page);
    show("hidden");
    jest.advanceTimersByTime(500);
    show("visible");
    expect(onTick).not.toHaveBeenCalled();
    stop();
  });
});
