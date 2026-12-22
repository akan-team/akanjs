import { describe, expect, test } from "bun:test";
import { PreviewStepRunner, type PreviewStepView } from "./PreviewStepRunner";

const viewAnsweringAfter = (answerMs: number) => {
  const state = { pending: false };
  const view: PreviewStepView = {
    loading: false,
    evaluate: async () => {
      if (state.pending) throw new Error("Invalid state: an evaluate() is already pending");
      state.pending = true;
      await Bun.sleep(answerMs);
      state.pending = false;
      return "missing";
    },
    click: async () => {},
    type: async () => {},
    press: async () => {},
  };
  return { state, view };
};

describe("PreviewStepRunner", () => {
  test("leaves no evaluate pending when the bound expires before the page answers", async () => {
    const { state, view } = viewAnsweringAfter(250);
    const runner = new PreviewStepRunner(view, { deadline: Date.now() + 50, settleMs: 0 });
    const { error } = await runner.run([{ action: "click", selector: "#slow" }]);
    expect(error).toBe('step 1 of 1, click "#slow": no element matches the selector');
    expect(state.pending).toBe(false);
    expect(await view.evaluate("document.title")).toBe("missing");
  });

  test("gives up on a page that never answers", async () => {
    const { state, view } = viewAnsweringAfter(PreviewStepRunner.answerMs * 3);
    const started = Date.now();
    const runner = new PreviewStepRunner(view, { deadline: started + 50, settleMs: 0 });
    await runner.run([{ action: "click", selector: "#stuck" }]);
    expect(state.pending).toBe(true);
    expect(Date.now() - started).toBeLessThan(PreviewStepRunner.answerMs * 2);
  });
});
