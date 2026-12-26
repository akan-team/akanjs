import { describe, expect, test } from "bun:test";
import { type TagDriver, type TagFailure, type TagForm, TagTask } from "./tagTask.ts";
import vectors from "./vectors/task.json";

/** Runs `[what happens, ...what the task asks for]`; ios and android run the same steps in scripts/nfc-vectors.ts. */
class Recorder implements TagDriver {
  asked: string[] = [];
  again = () => void this.asked.push("again");
  open = () => void this.asked.push("open");
  read = () => void this.asked.push("read");
  write = () => void this.asked.push("write");
  done = (failure: TagFailure | null) =>
    void this.asked.push(`done ${failure ? `${failure.code} ${failure.reason ?? "-"}` : "ok"}`);
}

function happen(task: TagTask, step: string) {
  const [name, first = "", second] = step.split(" ");
  if (name === "found") return task.found(Number(first));
  if (name === "opened") return task.opened(first as TagForm, Number(second));
  if (name === "moved" || name === "lost" || name === "refused") return task[name]();
  if (name === "closed") return task.ended({ code: "CANCELLED" });
  if (name === "late") return task.ended({ code: "TIMEOUT" });
  if (name === "off") return task.ended({ code: "NOT_FOUND", reason: "off" });
  throw new Error(`unknown step ${step}`);
}

describe("one tag, from the call to its answer", () => {
  for (const { name, needed, steps } of vectors.tasks)
    test(name, () => {
      const driver = new Recorder();
      const task = new TagTask(driver, needed ?? null);
      for (const [step = "", ...wanted] of steps) {
        driver.asked = [];
        happen(task, step);
        expect({ step, asked: driver.asked }).toEqual({ step, asked: wanted });
      }
    });
});
