import { afterAll, beforeAll, describe, expect, it, mock } from "bun:test";

class FakeAudio {
  static readonly made: FakeAudio[] = [];
  state = "suspended";
  constructor() {
    FakeAudio.made.push(this);
  }
  resume = async () => void (this.state = "running");
  suspend = async () => void (this.state = "suspended");
  close = async () => void (this.state = "closed");
}

describe("useChimeAudio", () => {
  const page = new EventTarget();
  const before = { window: Reflect.get(globalThis, "window"), AudioContext: Reflect.get(globalThis, "AudioContext") };
  let leave = () => undefined as unknown;

  beforeAll(() => {
    Object.assign(globalThis, { window: page, AudioContext: FakeAudio });
    void mock.module("react", () => ({ useEffect: (run: () => () => unknown) => (leave = run()) }));
  });
  afterAll(() => Object.assign(globalThis, before));

  it("has no audio before a gesture, and wakes the audio the page or the system put to sleep after one", async () => {
    const { useChimeAudio } = await import("./useChimeAudio");
    const { acquireAudio } = useChimeAudio();
    expect(await acquireAudio()).toBeNull();
    page.dispatchEvent(new Event("pointerdown"));
    const [audio] = FakeAudio.made;
    audio.state = "suspended";
    expect((await acquireAudio())?.state).toBe("running");
    page.dispatchEvent(new Event("pointerdown"));
    expect(FakeAudio.made).toHaveLength(1);
    leave();
    expect(audio.state).toBe("closed");
    expect(await acquireAudio()).toBeNull();
  });
});
