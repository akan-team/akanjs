import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { snapshotSession } from "./codeSnapshotSession.fixture";

type Disk = Map<string, string>;

/** A text the person wrote, and since then only the agent has worked where it was and where it went. */
interface Untouched {
  text: string;
  prompt: number;
  place: string;
  holder: string | null;
}

class UndoPlay {
  static readonly #files = ["agent.ts", "mine.ts", "both.ts", "new.ts", "lib/a.ts", "lib/b.ts", "src/a.ts"];

  readonly #session: Awaited<ReturnType<typeof snapshotSession>>;
  readonly #random: () => number;
  readonly #acts: string[] = [];
  readonly #prompts: { disk: Disk; behind: number }[] = [];
  readonly #redo: { disk: Disk; owed: Set<string>; next: number; hasMoved: boolean }[] = [];
  /** Each text the person wrote and has not replaced or deleted since. */
  #owed = new Set<string>();
  #untouched: Untouched[] = [];
  /** What the agent took out of the workspace, as `git stash` does, and what it brought back of it. */
  readonly #shelf: string[] = [];
  readonly #broughtBack = new Set<string>();
  #next = -1;
  #texts = 0;

  private constructor(session: Awaited<ReturnType<typeof snapshotSession>>, seed: number) {
    this.#session = session;
    let state = seed * 2_654_435_761;
    this.#random = () => {
      state = (Math.imul(state ^ (state >>> 15), 2_246_822_519) + 1_779_033_703) >>> 0;
      return ((state ^ (state >>> 13)) >>> 0) / 2 ** 32;
    };
  }

  static async run(seed: number, length: number) {
    const play = new UndoPlay(await snapshotSession(), seed);
    try {
      await play.#prompt();
      for (let act = 0; act < length; act += 1) await play.#act();
    } catch (error) {
      throw new Error(`Seed ${seed}, after\n${play.#acts.join("\n")}`, { cause: error });
    } finally {
      await play.#session.store.dispose();
    }
  }

  #pick<T>(from: readonly T[]): T {
    return from[Math.floor(this.#random() * from.length)] as T;
  }

  async #act() {
    const roll = this.#random();
    if (roll < 0.35) this.#byPerson();
    else if (roll < 0.65) await this.#byAgent();
    else if (roll < 0.75) await this.#prompt();
    else if (roll < 0.86) await this.#undo(false);
    else if (roll < 0.9) await this.#undo(true);
    else await this.#redoOne();
  }

  #disk(): Disk {
    const names = readdirSync(this.#session.at("."), { recursive: true, encoding: "utf8" });
    const files = names.map((name) => name.replaceAll("\\", "/")).filter((name) => /^(?!\.git\/).*\.ts$/.test(name));
    return new Map(files.toSorted().map((file) => [file, this.#session.read(file) ?? ""]));
  }

  #text(author: string) {
    this.#texts += 1;
    return `${author} ${this.#texts}\n`;
  }

  #byPerson() {
    const { at, read } = this.#session;
    const file = this.#pick(UndoPlay.#files);
    const text = read(file);
    const kind = this.#pick(["write", "write", "add", "delete", "move"]);
    this.#touchRedo();
    if (kind === "write" || kind === "add" || text === undefined) {
      this.#write(file, `${kind === "add" ? (text ?? "") : ""}${this.#text("person")}`);
    } else if (kind === "delete") {
      rmSync(at(file));
      this.#drop(text);
      this.#touch(file);
    } else {
      const to = this.#pick(UndoPlay.#files);
      if (to === file) return;
      mkdirSync(path.dirname(at(to)), { recursive: true });
      this.#drop(read(to));
      renameSync(at(file), at(to));
      this.#touch(file, to);
      if (!text.includes("agent")) this.#owed.add(text);
      this.#acts.push(`person moves ${file} to ${to}`);
      return;
    }
    this.#acts.push(`person: ${kind} ${file}`);
  }

  #write(file: string, written: string) {
    this.#drop(this.#session.read(file));
    this.#session.write(file, written);
    this.#touch(file);
    this.#owed.add(written);
    this.#untouched.push({ text: written, prompt: this.#prompts.length - 1, place: file, holder: file });
  }

  #touch(...files: string[]) {
    this.#untouched = this.#untouched.filter(
      ({ place, holder }) => !files.includes(place) && !(holder && files.includes(holder)),
    );
  }

  //? Where each file's content is after an act of the agent; one that is not named stays.
  #follow(places: Record<string, string | null>) {
    const isTaken = new Set(Object.values(places));
    for (const one of this.#untouched) {
      if (!one.holder) continue;
      const to = places[one.holder];
      if (to !== undefined) one.holder = to;
      else if (isTaken.has(one.holder)) one.holder = null;
    }
  }

  #touchRedo() {
    for (const entry of this.#redo) entry.hasMoved = true;
  }

  #drop(text: string | undefined) {
    if (text === undefined) return;
    this.#owed.delete(text);
    for (const { owed } of this.#redo) owed.delete(text);
  }

  async #byAgent() {
    const { at, read, write, edit, command, git } = this.#session;
    const [file, to, other] = [0, 1, 2].map(() => this.#pick(UndoPlay.#files)) as [string, string, string];
    const kind = this.#pick([
      "tool",
      "add",
      "write",
      "delete",
      "move",
      "move",
      "rewrite",
      "copy",
      "swap",
      "folder",
      "stash",
      "shelve",
      "unshelve",
      "check",
    ]);
    this.#acts.push(`agent: ${kind} ${file} ${to} ${other}`);
    this.#touchRedo();
    const text = read(file);
    if (kind === "check") return await this.#check(file, to);
    if (kind === "stash") {
      const before = this.#disk();
      await command(() => git("stash", "-qu"));
      if (git("stash", "list")) await command(() => git("stash", "pop", "-q"));
      return expect(this.#disk()).toEqual(before);
    }
    if (kind === "shelve") {
      if (text === undefined) return;
      this.#shelf.push(text);
      this.#follow({ [file]: null });
      return await command(() => rmSync(at(file)));
    }
    if (kind === "unshelve") {
      const shelved = this.#shelf.pop();
      if (shelved === undefined) return;
      this.#broughtBack.add(shelved);
      this.#follow({ shelf: file });
      return await command(() => write(file, shelved));
    }
    if (kind === "tool") return edit(file, `${this.#random() < 0.5 ? (text ?? "") : ""}${this.#text("agent")}`);
    const move = (from: string, target: string) => {
      if (read(from) === undefined || from === target) return;
      mkdirSync(path.dirname(at(target)), { recursive: true });
      renameSync(at(from), at(target));
    };
    //? Of a text moved and changed at once onto another file, nothing tells that it is there.
    if (kind === "rewrite" && read(to) !== undefined) return;
    if (text !== undefined && file !== to) {
      if (kind === "delete") this.#follow({ [file]: null });
      if (kind === "move" || kind === "rewrite") this.#follow({ [file]: to });
      if (kind === "copy") this.#follow({ [file]: file, [`${file} copied`]: to });
      if (kind === "swap") this.#follow({ [file]: to, [to]: read(to) === undefined ? to : file });
      const inFolder = ["a.ts", "b.ts"].map((name) => [`lib/${name}`, `moved/${name}`]);
      if (kind === "folder" && read("lib/a.ts")) this.#follow(Object.fromEntries(inFolder));
    }
    await command(() => {
      if (kind === "add") write(file, `${text ?? ""}${this.#text("agent")}`);
      else if (kind === "write") write(file, this.#text("agent"));
      else if (text === undefined) return;
      else if (kind === "delete") rmSync(at(file));
      else if (kind === "move") move(file, to);
      else if (kind === "rewrite") {
        move(file, to);
        write(to, `${text}${this.#text("agent")}`);
      } else if (kind === "copy" && file !== to) {
        mkdirSync(path.dirname(at(to)), { recursive: true });
        copyFileSync(at(file), at(to));
      } else if (kind === "swap") {
        move(file, "held.ts");
        move(to, file);
        move("held.ts", to);
      } else if (kind === "folder" && read("lib/a.ts")) {
        rmSync(at("moved"), { recursive: true, force: true });
        renameSync(at("lib"), at("moved"));
      }
    });
  }

  /** `akan verify` formats what the agent made, while the person saves another file. */
  async #check(fixed: string, saved: string) {
    const { read, write, check } = this.#session;
    const isOfAgent = (file: string) => !!read(file)?.includes("agent");
    await check(() => {
      if (/^(?:agent \d+\n)+$/.test(read(fixed) ?? "")) write(fixed, `${read(fixed)}${this.#text("agent")}`);
      if (saved !== fixed && !isOfAgent(saved)) this.#write(saved, this.#text("person"));
    });
  }

  async #prompt() {
    this.#acts.push("prompt");
    await this.#session.store.commitRevert();
    await this.#session.store.captureAsync("prompt");
    this.#redo.length = 0;
    this.#next = this.#prompts.push({ disk: this.#disk(), behind: this.#next }) - 1;
  }

  async #undo(all: boolean) {
    const { store } = this.#session;
    const before = this.#disk();
    const undone = await store.stageRevertAsync(undefined, { all });
    this.#acts.push(`${all ? "undo all" : "undo"} ${JSON.stringify(undone)}`);
    if (!undone) return;
    const index = Number(undone.checkpointId.replace("snap-", "")) - 1;
    const { disk, behind } = this.#prompts[index] ?? { disk: new Map<string, string>(), behind: -1 };
    const after = this.#disk();
    const texts = new Set(after.values());
    this.#redo.push({ disk: before, owed: new Set(this.#owed), next: this.#next, hasMoved: false });
    this.#next = behind;
    const named = new Set([...undone.kept, ...undone.putBack, ...undone.leftOut, ...undone.failed]);
    const differing = [...new Set([...disk.keys(), ...after.keys()])].filter(
      (file) => disk.get(file) !== after.get(file),
    );
    expect(differing.filter((file) => !named.has(file))).toEqual([]);
    if (all) {
      expect(undone.kept).toEqual([]);
      this.#owed = new Set([...this.#owed].filter((text) => texts.has(text)));
      this.#settle(after);
      return;
    }
    const isIn = (disk: Disk) => (text: string) => [...disk.values()].some((held) => held.startsWith(text));
    const here = new Set(before.values());
    //? What the agent brought back over another version of the file goes with the undo, when an earlier one has it.
    const earlier = new Set(this.#prompts.slice(0, index).flatMap((prompt) => [...prompt.disk.values()]));
    const owed = [...this.#owed].filter((text) => !this.#broughtBack.has(text) || !earlier.has(text));
    expect(owed.filter((text) => here.has(text) && !texts.has(text))).toEqual([]);
    expect(owed.filter(isIn(before)).filter((text) => !isIn(after)(text))).toEqual([]);
    //? A command may put a text over one of the person's, and lose its own place since: the one that is on disk stays.
    const isTaken = (file: string) => {
      const text = after.get(file) ?? "";
      return this.#owed.has(text) || (text !== disk.get(file) && [...disk.values()].includes(text));
    };
    const due = this.#untouched.filter(({ prompt, place }) => prompt >= index && !isTaken(place));
    expect(due.filter(({ text }) => !texts.has(text))).toEqual([]);
    this.#settle(after);
  }

  #settle(disk: Disk) {
    const placeOf = new Map([...disk].map(([file, text]) => [text, file]));
    this.#untouched = this.#untouched.flatMap((one) => {
      const place = placeOf.get(one.text);
      return place ? [{ ...one, place, holder: place }] : [];
    });
  }

  async #redoOne() {
    const here = new Set(this.#disk().values());
    const redone = await this.#session.store.redoAsync();
    this.#acts.push(`redo ${JSON.stringify(redone)}`);
    const entry = this.#redo.pop();
    expect(!!redone).toBe(!!entry);
    if (!entry) return;
    const after = this.#disk();
    if (!entry.hasMoved) expect(after).toEqual(entry.disk);
    const texts = new Set(after.values());
    const before = new Set(entry.disk.values());
    //? A redo may take again what the agent had written over before the undo.
    const owed = [...this.#owed].filter((text) => here.has(text) && (before.has(text) || !entry.owed.has(text)));
    expect(owed.filter((text) => !texts.has(text))).toEqual([]);
    this.#owed = new Set([...entry.owed, ...this.#owed]);
    this.#settle(after);
    this.#next = entry.next;
  }
}

const first = Number(process.env.AKAN_UNDO_SEED ?? 1);
const runs = Number(process.env.AKAN_UNDO_RUNS ?? 6);
test(
  "what a person wrote is in some file after every undo and redo, in random sequences",
  async () => {
    const failed: unknown[] = [];
    for (let seed = first; seed < first + runs; seed += 1)
      await UndoPlay.run(seed, 30).catch((error: unknown) => failed.push(error));
    if (failed.length) throw new AggregateError(failed, `${failed.length} of ${runs} sequences lost a text`);
  },
  runs * 30_000,
);
