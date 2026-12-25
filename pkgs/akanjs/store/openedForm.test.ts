import { describe, expect, test } from "bun:test";
import { dayjs } from "akanjs/base";
import { ConstantRegistry, immerify, via } from "akanjs/constant";
import { OpenedForm } from "./openedForm";

const model = <Input extends object>(refName: string, input: Input) => {
  const Obj = via(input as never, () => ({}));
  const Light = via(Obj, ["title"] as never, () => ({}));
  const Full = via(Obj, Light, () => ({}));
  const Insight = via(Full, () => ({}));
  ConstantRegistry.buildModel(refName, input as never, Obj, Full, Light, Insight, {});
  return Full as unknown as new () => { set: (value: object) => object };
};
const Author = model(
  "openedAuthor",
  via((f) => ({ title: f(String) })),
);
const Post = model(
  "openedPost",
  via((f) => ({
    title: f(String),
    body: f(String).optional(),
    tags: f([String]),
    due: f(Date).optional(),
    author: f(Author as never).optional(),
  })),
);
const [MINA, JUN] = ["a".repeat(24), "b".repeat(24)];
const postOf = (fields: object) => immerify(Post as never, new Post().set(fields));

describe("OpenedForm", () => {
  const first = { title: "Plan", tags: ["a"], due: dayjs("2026-01-01"), author: { id: MINA, title: "Mina" } };
  const opened = () => new OpenedForm(postOf(first), Post as never);

  test("names what differs from the opened form, whatever object holds it", () => {
    expect(opened().changedIn(postOf(first))).toEqual([]);
    expect(opened().changedIn(postOf({ ...first, tags: ["a", "b"], body: "x" }))).toEqual(["body", "tags"]);
    expect(opened().changedIn(postOf({ ...first, due: null }))).toEqual(["due"]);
  });

  test("counts a relation by its id", () => {
    expect(opened().changedIn(postOf({ ...first, author: { id: MINA, title: "Mina Kim" } }))).toEqual([]);
    expect(opened().changedIn(postOf({ ...first, author: { id: JUN, title: "Mina" } }))).toEqual(["author"]);
  });

  test("names what the app moved with a form of its own, even where a person then puts it back", () => {
    const form = opened();
    form.setWhole(form.form, postOf({ ...first, body: "read again" }));
    expect(form.changedIn(postOf(first))).toEqual(["body"]);
    form.setWhole(postOf(first), form.form);
    expect(form.changedIn(postOf(first))).toEqual([]);
  });

  test("gives the values it opened with until one refusal, then only names", () => {
    const form = opened();
    const typed = postOf({ ...first, title: "Minutes" });
    expect(form.namedIn(typed, { refuseOverwrite: true })).toEqual({ title: "Plan" });
    form.failed(["title"], { isOverwrite: true });
    expect(form.namedIn(typed, { refuseOverwrite: true })).toEqual(["title"]);
    expect(form.changedIn(postOf(first))).toEqual([]);
  });

  test("keeps naming what a save without an answer may have written", () => {
    const form = opened();
    form.failed(["title"], { isOverwrite: false });
    expect(form.changedIn(postOf(first))).toEqual(["title"]);
  });
});
