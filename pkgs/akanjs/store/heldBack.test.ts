import { describe, expect, test } from "bun:test";
import { dayjs, enumOf, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { heldBackOf } from "./heldBack";

class HeldKind extends enumOf("heldKind", ["one", "other"] as const) {}
const Stop = via((field) => ({ city: field(String), nights: field(Int, { default: 1, min: 1 }) }));
ConstantRegistry.setScalar("heldStop" as never, Stop as never);
const Input = via((field) => ({
  title: field(String, { minlength: 2 }),
  memo: field(String).optional(),
  day: field(Date),
  kind: field(HeldKind, { default: "one" }),
  first: field(Stop),
  stops: field([Stop]),
}));
const Obj = via(Input, () => ({}));
const Light = via(Obj, ["title"] as const, () => ({}));
const Full = via(Obj, Light, () => ({}));
const Insight = via(Full, (field) => ({ count: field(Int, { default: 0 }) }));
ConstantRegistry.buildModel("heldVisit" as never, Input, Obj, Full, Light, Insight, {});

const whole = {
  title: "Checkup",
  memo: null,
  day: dayjs("2026-07-01"),
  kind: "one",
  first: { city: "Seoul", nights: 1 },
  stops: [{ city: "Seoul", nights: 1 }],
};
const refusal = "The heldVisit form is not ready to submit.";

describe("what holds a form back", () => {
  test.each([
    ["nothing, where the app or an upload holds it back", {}, ""],
    ["an empty text and one too short", { title: "" }, " Empty, or holding what the model refuses: title."],
    ["a text too short", { title: "C" }, " Empty, or holding what the model refuses: title."],
    ["a value of no enum", { kind: "third" }, " Empty, or holding what the model refuses: kind."],
    ["a missing date by itself", { day: null }, " No date is chosen yet for day."],
    [
      "a field inside a value object, and one inside a list of them",
      { first: { city: "", nights: 0 }, stops: [whole.stops[0], { city: "", nights: 1 }] },
      " Empty, or holding what the model refuses: first.city, first.nights, stops.1.city.",
    ],
    [
      "dates and other fields side by side",
      { day: null, title: "", memo: "" },
      " No date is chosen yet for day. Empty, or holding what the model refuses: title.",
    ],
  ])("names %s", (_, given, named) => {
    expect(heldBackOf("heldVisit", { ...whole, ...given })).toBe(`${refusal}${named}`);
  });
});
