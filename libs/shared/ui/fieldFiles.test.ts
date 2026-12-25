import { expect, test } from "bun:test";
import { fieldFilesOf } from "./fieldFiles";

const fileOf = (id: string, status = "active") => ({ id, status });
const fieldOf = (...held: ReturnType<typeof fileOf>[]) => {
  const holder = { held, hold: (files: ReturnType<typeof fileOf>[]) => void files, drawAgain: () => undefined };
  const ids = () => holder.held.map(({ id }) => id);
  return { holder, ids, files: fieldFilesOf(holder) };
};
/** Of a page that passes the same `value` each time and does something with every file it is handed. */
const passingFieldOf = (...value: ReturnType<typeof fileOf>[]) => {
  const handed: string[] = [];
  const holder = {
    held: value,
    hold: (files: ReturnType<typeof fileOf>[]) => void handed.push(files.map(({ id }) => id).join()),
    drawAgain: () => {
      holder.held = value;
    },
  };
  return { handed, files: fieldFilesOf(holder) };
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

test("a page that keeps none of the files is handed each of them once", async () => {
  const list = passingFieldOf();
  await list.files.add(Promise.resolve([fileOf("a")]));
  await list.files.add(Promise.resolve([fileOf("b")]));
  expect(list.handed).toEqual(["a", "b"]);

  const single = passingFieldOf();
  const [slow, quick, next] = [later(), later(), later()];
  const out = [single.files.replace(slow.promise), single.files.replace(quick.promise)];
  quick.resolve([fileOf("quick")]);
  await out[1];
  slow.resolve([fileOf("slow")]);
  await out[0];
  const last = single.files.replace(next.promise);
  next.resolve([fileOf("next")]);
  await last;
  expect(single.handed).toEqual(["quick", "slow", "next"]);
});

test("a field of one file shows picks answered in turn one after the other", async () => {
  const { ids, files } = fieldOf(fileOf("old"));
  const [first, second] = [later(), later()];
  const out = [files.replace(first.promise), files.replace(second.promise)];
  first.resolve([fileOf("first")]);
  await out[0];
  expect(ids()).toEqual(["first"]);
  second.resolve([fileOf("second")]);
  await out[1];
  expect(ids()).toEqual(["second"]);
});

test("a field of one file emptied during an upload stays empty", async () => {
  const { holder, ids, files } = fieldOf(fileOf("old"));
  const upload = later();
  const out = files.replace(upload.promise);
  holder.held = [];
  upload.resolve([fileOf("late")]);
  await out;
  expect(ids()).toEqual([]);
});

test("files on their way take up room, until they are answered or refused", async () => {
  const { files } = fieldOf(fileOf("x"));
  const [refused, answered] = [later(), later()];
  expect(files.hasRoomFor(1, 2)).toBeTrue();
  const failing = files.sending(1, async () => void (await refused.promise));
  expect(files.hasRoomFor(1, 2)).toBeFalse();
  expect(files.hasRoomFor(1, 3)).toBeTrue();
  refused.reject(new Error("refused"));
  await expect(failing).rejects.toThrow("refused");
  expect(files.hasRoomFor(1, 2)).toBeTrue();
  const sent = files.sending(1, async () => await files.add(answered.promise));
  answered.resolve([fileOf("a")]);
  await sent;
  expect(files.hasRoomFor(1, 2)).toBeFalse();
  expect(files.hasRoomFor(1, 3)).toBeTrue();
});
