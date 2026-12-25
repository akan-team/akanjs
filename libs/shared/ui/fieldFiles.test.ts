import { expect, test } from "bun:test";
import { fieldFilesOf } from "./fieldFiles";

const fileOf = (id: string, status = "active") => ({ id, status });
const fieldOf = (...held: ReturnType<typeof fileOf>[]) => {
  const holder = { held, hold: (files: ReturnType<typeof fileOf>[]) => void files };
  const ids = () => holder.held.map(({ id }) => id);
  return { holder, ids, files: fieldFilesOf(holder) };
};
const later = () => Promise.withResolvers<ReturnType<typeof fileOf>[]>();

test("two picks both stay, whichever is answered first", async () => {
  const { ids, files } = fieldOf(fileOf("x"));
  const [first, second] = [later(), later()];
  const out = [files.add(first.promise), files.add(second.promise)];
  second.resolve([fileOf("b")]);
  first.resolve([fileOf("a")]);
  await Promise.all(out);
  expect(ids().sort()).toEqual(["a", "b", "x"]);
});

test("a file taken out while another uploads stays out", async () => {
  const { holder, ids, files } = fieldOf(fileOf("x"), fileOf("y"));
  const upload = later();
  const out = files.add(upload.promise);
  holder.held = [fileOf("y")];
  upload.resolve([fileOf("a")]);
  await out;
  expect(ids()).toEqual(["y", "a"]);
});

test("a file read again is updated where it is held, and does not come back once it is not", () => {
  const { holder, files } = fieldOf(fileOf("x"), fileOf("up", "uploading"));
  files.refresh([fileOf("up")]);
  expect(holder.held).toEqual([fileOf("x"), fileOf("up")]);
  holder.held = [fileOf("x")];
  const kept = holder.held;
  files.refresh([fileOf("up", "failed")]);
  expect(holder.held).toBe(kept);
});

test("a field of one file keeps the newest pick, and a file it was given meanwhile", async () => {
  const { holder, ids, files } = fieldOf(fileOf("old"));
  const [slow, quick, late] = [later(), later(), later()];
  const out = [files.replace(slow.promise), files.replace(quick.promise)];
  quick.resolve([fileOf("quick")]);
  await out[1];
  slow.resolve([fileOf("slow")]);
  await out[0];
  expect(ids()).toEqual(["quick"]);
  const last = files.replace(late.promise);
  holder.held = [fileOf("given")];
  late.resolve([fileOf("late")]);
  await last;
  expect(ids()).toEqual(["given"]);
});
