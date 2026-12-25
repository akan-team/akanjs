import { beforeEach, describe, expect, it, mock } from "bun:test";

type Lacks = { name: string | null; code: string | null };

describe("useStepPress", () => {
  let slotList: unknown[] = [];
  let slotIdx = 0;
  let toldNum = 0;
  let isMounted = false;
  let effect = { run: () => undefined as unknown, dep: 0 };
  let ranDep = 0;
  const went: string[] = [];

  const stepOf = async (lacks: Lacks, onGo: () => unknown = () => went.push("went")) => {
    const { useStepPress } = await import("./useStepPress");
    slotIdx = 0;
    const step = useStepPress({ lacks, onGo });
    if (effect.dep !== ranDep) {
      ranDep = effect.dep;
      effect.run();
    }
    return step;
  };
  const press = async (lacks: Lacks, onGo?: () => unknown) => {
    (await stepOf(lacks, onGo)).form.action();
    await stepOf(lacks, onGo);
    return (await stepOf(lacks, onGo)).said;
  };

  beforeEach(() => {
    slotList = [];
    toldNum = 0;
    isMounted = false;
    ranDep = 0;
    went.length = 0;
    void mock.module("react", () => ({
      useRef: (first: unknown) => (slotList[slotIdx++] ??= { current: first }),
      useState: (first: unknown) => {
        const idx = slotIdx++;
        const kept = (slotList[idx] ??= { value: first }) as { value: unknown };
        return [
          kept.value,
          (next: unknown) => {
            kept.value = typeof next === "function" ? (next as (now: unknown) => unknown)(kept.value) : next;
          },
        ];
      },
      useEffect: (run: () => unknown, [dep]: number[]) => {
        if (dep !== undefined) return void (effect = { run, dep });
        if (!isMounted) run();
        isMounted = true;
      },
    }));
    void mock.module("./tellTyped", () => ({ tellTyped: () => (toldNum += 1) }));
  });

  it("says nothing before a press, and at a press the first thing that is missing", async () => {
    const empty = { name: "Write a name", code: "Write the code" };
    expect((await stepOf(empty)).said).toEqual({});
    expect(await press(empty)).toEqual({ name: "Write a name" });
    expect(await press({ name: null, code: "Write the code" })).toEqual({ code: "Write the code" });
    expect(went).toEqual([]);
  });

  it("takes the words back once they no longer hold", async () => {
    expect(await press({ name: "Write a name", code: null })).toEqual({ name: "Write a name" });
    expect((await stepOf({ name: "Check the name", code: null })).said).toEqual({});
    expect((await stepOf({ name: null, code: null })).said).toEqual({});
  });

  it("goes on what the fields hold, told of when the page comes alive and again at a press", async () => {
    const step = await stepOf({ name: "Write a name", code: null });
    expect(toldNum).toBe(1);
    step.form.action();
    expect(toldNum).toBe(2);
    await stepOf({ name: null, code: null });
    expect(went).toEqual(["went"]);
  });

  it("says that it is sending from the press to the answer, a refusal too", async () => {
    const full = { name: null, code: null };
    const refusals: ((error: Error) => void)[] = [];
    const send = () => new Promise<void>((_, reject) => refusals.push(reject));
    expect((await stepOf(full, send)).isSending).toBe(false);
    await press(full, send);
    expect((await stepOf(full, send)).isSending).toBe(true);
    refusals[0]?.(new Error("refused"));
    await Promise.resolve();
    await Promise.resolve();
    expect((await stepOf(full, send)).isSending).toBe(false);
  });

  it("sends once for presses in a row, and again after an answer, a refusal too", async () => {
    const full = { name: null, code: null };
    const answers: { answer: () => void; refuse: (error: Error) => void }[] = [];
    const send = () =>
      new Promise<void>((resolve, reject) => {
        answers.push({ answer: resolve, refuse: reject });
      });
    await press(full, send);
    await press(full, send);
    expect(answers).toHaveLength(1);
    answers[0]?.refuse(new Error("refused"));
    await Bun.sleep(0);
    await press(full, send);
    expect(answers).toHaveLength(2);
    answers[1]?.answer();
    await Bun.sleep(0);
    await press(full, send);
    expect(answers).toHaveLength(3);
  });
});
