import { describe, expect, test } from "bun:test";
import { BluetoothLink, type LinkDriver, pieces } from "../src/link.ts";
import vectors from "./vectors/link.json";

/** Runs `[what happens, ...what the link asks for]`; ios and android run the same steps in scripts/bluetooth-vectors.ts. */
class Recorder implements LinkDriver {
  asked: string[] = [];
  open = (again: boolean) => void this.asked.push(`open ${again ? "again" : "first"}`);
  prepare = () => void this.asked.push("prepare");
  notify = (key: string) => void this.asked.push(`notify ${key}`);
  waitFor = (ms: number) => void this.asked.push(`wait ${ms}`);
  shut = () => void this.asked.push("shut");
  answer: LinkDriver["answer"] = (failure) =>
    void this.asked.push(`answer ${failure ? `${failure.code} ${failure.message}` : "ok"}`);
  tell: LinkDriver["tell"] = (state) => void this.asked.push(`tell ${state}`);
}

function happen(link: BluetoothLink, step: string) {
  const [name = "", ...rest] = step.split(" ");
  const text = rest.join(" ");
  if (name === "lost") return link.lost({ code: "NOT_FOUND", message: text });
  if (name === "refused") return link.refused({ code: "PERMISSION_DENIED", message: text });
  if (name === "subscribed" || name === "unsubscribed") return link[name](text);
  if (name === "on" || name === "off") return link.radio(name === "on");
  const inputs = ["start", "opened", "prepared", "notified", "waited", "late", "changed", "keep", "close"] as const;
  const input = inputs.find((each) => each === name);
  if (!input) throw new Error(`unknown step ${step}`);
  link[input]();
}

describe("the life of a connection", () => {
  for (const { name, reconnect, steps } of vectors.links)
    test(name, () => {
      const driver = new Recorder();
      const link = new BluetoothLink(driver, reconnect);
      for (const [step = "", ...wanted] of steps) {
        driver.asked = [];
        happen(link, step);
        expect({ step, asked: driver.asked }).toEqual({ step, asked: wanted });
      }
    });

  test("where a long value is cut", () => {
    for (const [length, size, cuts] of vectors.pieces as [number, number, string][])
      expect(
        pieces(length, size)
          .map(([start, end]) => `${start}-${end}`)
          .join(" "),
      ).toBe(cuts);
  });
});
