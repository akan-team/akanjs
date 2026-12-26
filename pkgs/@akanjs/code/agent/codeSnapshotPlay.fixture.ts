import { expect } from "bun:test";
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
  /** Where the agent last put it as it was: it belongs there once the person has used its own place again. */
  brought?: string;
}

/** Plays acts such as `agent move mine.ts both.ts`, and asks after every undo and redo that no text of the person's is gone. */
export class UndoPlay {
  static readonly #files = ["agent.ts", "mine.ts", "both.ts", "new.ts", "lib/a.ts", "lib/b.ts", "src/a.ts"];
  static readonly #person = ["write", "write", "add", "delete", "move"];
  static readonly #agent = [
    ...["tool", "tool-add", "add", "write", "delete", "move", "move", "rewrite", "copy", "swap", "folder"],
    ...["stash", "shelve", "unshelve", "check"],
  ];

  readonly #session: Awaited<ReturnType<typeof snapshotSession>>;
  readonly #prompts: { disk: Disk; behind: number }[] = [];
  readonly #redo: { disk: Disk; undone: Disk; owed: Set<string>; next: number; hasMoved: boolean }[] = [];
  /** Each text the person wrote and has not replaced or deleted since. */
  #owed = new Set<string>();
  #untouched: Untouched[] = [];
  /** What the agent took out of the workspace, as `git stash` does, and what it brought back of it. */
  readonly #shelf: string[] = [];
  readonly #broughtBack = new Set<string>();
  #next = -1;
  #texts = 0;

  private constructor(session: Awaited<ReturnType<typeof snapshotSession>>) {
    this.#session = session;
  }

  static random(seed: number, length: number): string[] {
    let state = seed * 2_654_435_761;
    const random = () => {
      state = (Math.imul(state ^ (state >>> 15), 2_246_822_519) + 1_779_033_703) >>> 0;
      return ((state ^ (state >>> 13)) >>> 0) / 2 ** 32;
    };
    const pick = (from: readonly string[]) => from[Math.floor(random() * from.length)] ?? "";
    const act = () => {
      const roll = random();
      const files = `${pick(UndoPlay.#files)} ${pick(UndoPlay.#files)}`;
      if (roll < 0.35) return `person ${pick(UndoPlay.#person)} ${files}`;
      if (roll < 0.65) return `agent ${pick(UndoPlay.#agent)} ${files}`;
      if (roll < 0.75) return "prompt";
      if (roll < 0.86) return "undo";
      return roll < 0.9 ? "undo all" : "redo";
    };
    return ["prompt", ...Array.from({ length }, act)];
  }

  static async run(acts: readonly string[]) {
    const play = new UndoPlay(await snapshotSession());
    const played: string[] = [];
    for (const file of ["agent.ts", "mine.ts", "both.ts"]) play.#write(file, play.#text("person"));
    try {
      for (const act of acts) {
        played.push(act);
        const result = await play.#act(act);
        if (result) played.push(`  ${JSON.stringify(result)}`);
      }
    } catch (error) {
      throw new Error(`A text was lost, or a file not named, after\n${played.join("\n")}`, { cause: error });
    } finally {
      await play.#session.store.dispose();
    }
  }

  #act(act: string): Promise<unknown> | undefined {
    const [who, kind = "", file = "", to = file] = act.split(" ");
    if (who === "person") return this.#byPerson(kind, file, to);
    if (who === "agent") return this.#byAgent(kind, file, to);
    if (who === "prompt") return this.#prompt();
    return who === "undo" ? this.#undo(kind === "all") : this.#redoOne();
  }

  #disk(): Disk {
    const names = readdirSync(this.#session.at("."), { recursive: true, encoding: "utf8" });
    const files = names.map((name) => name.replaceAll("\\", "/")).filter((name) => /^(?!\.git\/).*\.ts$/.test(name));
    return new Map(files.toSorted().map((file) => [file, this.#session.read(file) ?? ""]));
  }

  //? All of one size: git on Windows must still see it when two of them change places.
  #text(author: string) {
    return this.#line(author)
      .padEnd(400, ".")
      .replace(/\n(\.*)$/, "$1\n");
  }

  //? Small beside a text, as an edit is: git finds a file that moved and changed at once by what is left of it.
  #line(author: string) {
    this.#texts += 1;
    return `${author} ${this.#texts}\n`;
  }

  #byPerson(kind: string, file: string, to: string): undefined {
    const { at, read } = this.#session;
    const text = read(file);
    this.#touchRedo();
    if (kind === "write" || kind === "add" || text === undefined) {
      this.#write(file, kind === "add" && text ? `${text}${this.#line("person")}` : this.#text("person"));
    } else if (kind === "delete") {
      rmSync(at(file));
      this.#drop(text);
      this.#touch(file);
    } else if (to !== file) {
      mkdirSync(path.dirname(at(to)), { recursive: true });
      this.#drop(read(to));
      renameSync(at(file), at(to));
      this.#touch(file, to);
      if (!text.includes("agent")) this.#owed.add(text);
    }
  }

  #write(file: string, written: string) {
    this.#drop(this.#session.read(file));
    this.#session.write(file, written);
    this.#touch(file);
    this.#owed.add(written);
    this.#untouched.push({ text: written, prompt: this.#prompts.length - 1, place: file, holder: file });
  }

  #touch(...files: string[]) {
    this.#untouched = this.#untouched.flatMap((one) => {
      if (one.holder && files.includes(one.holder)) return [];
      if (!files.includes(one.place)) return [one];
      return one.brought && !files.includes(one.brought) ? [{ ...one, place: one.brought }] : [];
    });
  }

  //? Where each file's content is after an act of the agent; one that is not named stays.
  #follow(places: Record<string, string | null>, isChanged = false) {
    const isTaken = new Set(Object.values(places));
    for (const one of this.#untouched) {
      if (!one.holder) continue;
      const to = places[one.holder];
      if (to && !isChanged && this.#session.read(one.holder) === one.text) one.brought = to;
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

  async #byAgent(kind: string, file: string, to: string): Promise<undefined> {
    const { edit, read } = this.#session;
    this.#touchRedo();
    if (kind === "stash") return await this.#stash();
    if (kind === "folder") return await this.#moveFolder();
    const text = read(file);
    if (kind === "check") return await this.#check(file, to);
    if (kind === "shelve" || kind === "unshelve") return await this.#shelve(kind, file);
    if (kind === "tool" || kind === "tool-add") {
      edit(file, kind === "tool-add" && text ? `${text}${this.#line("agent")}` : this.#text("agent"));
      return;
    }
    //? Of a text moved and changed at once onto another file, nothing tells that it is there.
    if (kind === "rewrite" && read(to) !== undefined) return;
    if (text !== undefined && file !== to) {
      if (kind === "delete") this.#follow({ [file]: null });
      if (kind === "move" || kind === "rewrite") this.#follow({ [file]: to }, kind === "rewrite");
      if (kind === "copy") this.#follow({ [file]: file, [`${file} copied`]: to });
      if (kind === "swap") this.#follow({ [file]: to, [to]: read(to) === undefined ? to : file });
    }
    await this.#command(kind, file, to);
  }

  async #command(kind: string, file: string, to: string) {
    const { at, read, write, command } = this.#session;
    const text = read(file);
    const move = (from: string, target: string) => {
      if (read(from) === undefined || from === target) return;
      mkdirSync(path.dirname(at(target)), { recursive: true });
      renameSync(at(from), at(target));
    };
    await command(() => {
      if (kind === "add" && text) write(file, `${text}${this.#line("agent")}`);
      else if (kind === "add") write(file, this.#text("agent"));
      else if (kind === "write") write(file, this.#text("agent"));
      else if (text === undefined) return;
      else if (kind === "delete") rmSync(at(file));
      else if (kind === "move") move(file, to);
      else if (kind === "rewrite") {
        move(file, to);
        write(to, `${text}${this.#line("agent")}`);
      } else if (kind === "copy" && file !== to) {
        mkdirSync(path.dirname(at(to)), { recursive: true });
        copyFileSync(at(file), at(to));
      } else if (kind === "swap") {
        move(file, "held.ts");
        move(to, file);
        move("held.ts", to);
      }
    });
  }

  async #moveFolder(): Promise<undefined> {
    const { at, read, command } = this.#session;
    if (!(read("lib/a.ts") ?? read("lib/b.ts"))) return;
    const inFolder = ["a.ts", "b.ts"].map((name) => [`lib/${name}`, `moved/${name}`]);
    this.#follow({ "moved/a.ts": null, "moved/b.ts": null, ...Object.fromEntries(inFolder) });
    await command(() => {
      rmSync(at("moved"), { recursive: true, force: true });
      renameSync(at("lib"), at("moved"));
    });
  }

  async #stash(): Promise<undefined> {
    const { command, git } = this.#session;
    const before = this.#disk();
    await command(() => git("stash", "-qu"));
    if (git("stash", "list")) await command(() => git("stash", "pop", "-q"));
    expect(this.#disk()).toEqual(before);
  }

  /** What a stash is when other work comes between it and its `pop`. */
  async #shelve(kind: "shelve" | "unshelve", file: string): Promise<undefined> {
    const { at, read, write, command } = this.#session;
    if (kind === "shelve") {
      const text = read(file);
      if (text === undefined) return;
      this.#shelf.push(text);
      this.#follow({ [file]: null });
      await command(() => rmSync(at(file)));
      return;
    }
    const shelved = this.#shelf.pop();
    if (shelved === undefined) return;
    this.#broughtBack.add(shelved);
    this.#follow({ shelf: file });
    await command(() => write(file, shelved));
  }

  /** `akan verify` formats what the agent made, while the person saves another file. */
  async #check(fixed: string, saved: string): Promise<undefined> {
    const { read, write, check } = this.#session;
    const isOfAgent = (file: string) => !!read(file)?.includes("agent");
    await check(() => {
      if (/^(?:agent [\d.]+\n)+$/.test(read(fixed) ?? "")) write(fixed, `${read(fixed)}${this.#line("agent")}`);
      if (saved !== fixed && !isOfAgent(saved)) this.#write(saved, this.#text("person"));
    });
  }

  async #prompt(): Promise<undefined> {
    await this.#session.store.commitRevert();
    await this.#session.store.captureAsync("prompt");
    this.#redo.length = 0;
    this.#next = this.#prompts.push({ disk: this.#disk(), behind: this.#next }) - 1;
  }

  async #undo(all: boolean) {
    const { store } = this.#session;
    const before = this.#disk();
    const undone = await store.stageRevertAsync(undefined, { all });
    if (!undone) return undone;
    const index = Number(undone.checkpointId.replace("snap-", "")) - 1;
    const { disk, behind } = this.#prompts[index] ?? { disk: new Map<string, string>(), behind: -1 };
    const after = this.#disk();
    this.#redo.push({ disk: before, undone: after, owed: new Set(this.#owed), next: this.#next, hasMoved: false });
    this.#next = behind;
    const named = new Set([...undone.kept, ...undone.putBack, ...undone.leftOut]);
    const differing = [...new Set([...disk.keys(), ...after.keys()])].filter(
      (file) => disk.get(file) !== after.get(file),
    );
    expect({ undone, unnamed: differing.filter((file) => !named.has(file)) }).toEqual({ undone, unnamed: [] });
    expect(undone.failed).toEqual([]);
    if (all) {
      const texts = new Set(after.values());
      expect(undone.kept).toEqual([]);
      this.#owed = new Set([...this.#owed].filter((text) => texts.has(text)));
    } else this.#expectNothingLost(before, after, index);
    this.#settle(after);
    return undone;
  }

  #expectNothingLost(before: Disk, after: Disk, index: number) {
    const texts = new Set(after.values());
    const here = new Set(before.values());
    const isIn = (disk: Disk) => (text: string) => [...disk.values()].some((held) => held.startsWith(text));
    //? What the agent brought back over another version of the file goes with the undo, when an earlier one has it.
    const earlier = new Set(this.#prompts.slice(0, index).flatMap((prompt) => [...prompt.disk.values()]));
    const owed = [...this.#owed].filter((text) => !this.#broughtBack.has(text) || !earlier.has(text));
    expect(owed.filter((text) => here.has(text) && !texts.has(text))).toEqual([]);
    expect(owed.filter(isIn(before)).filter((text) => !isIn(after)(text))).toEqual([]);
    //? A command may put a text over one of the person's, and lose its own place since: the one that is on disk stays.
    const checkpoint = this.#prompts[index]?.disk ?? new Map<string, string>();
    const isTaken = (file: string) => {
      const text = after.get(file) ?? "";
      return this.#owed.has(text) || (text !== checkpoint.get(file) && [...checkpoint.values()].includes(text));
    };
    //? One that was changed and then moved once more has no place of its own left: what is left of it stays there.
    const isLeft = ({ place, holder, brought }: Untouched) =>
      place === brought && !!holder && holder !== place && after.get(holder) === before.get(holder);
    const due = this.#untouched.filter(({ prompt, place }) => prompt >= index && !isTaken(place));
    expect(due.filter((one) => !texts.has(one.text) && !isLeft(one))).toEqual([]);
  }

  #settle(disk: Disk) {
    const placeOf = new Map([...disk].map(([file, text]) => [text, file]));
    this.#untouched = this.#untouched.flatMap((one) => {
      const place = placeOf.get(one.text);
      return place ? [{ ...one, place, holder: place, brought: undefined }] : [];
    });
  }

  async #redoOne() {
    const here = new Set(this.#disk().values());
    const redone = await this.#session.store.redoAsync();
    const entry = this.#redo.pop();
    expect(!!redone).toBe(!!entry);
    if (!entry) return redone;
    expect(redone?.failed).toEqual([]);
    const after = this.#disk();
    if (!entry.hasMoved) expect(after).toEqual(entry.disk);
    const texts = new Set(after.values());
    const before = new Set(entry.disk.values());
    //? A redo may take again what the undo had put back.
    const putBack = new Set([...entry.undone.values()].filter((text) => !before.has(text)));
    const owed = [...this.#owed].filter((text) => here.has(text) && !putBack.has(text));
    expect(owed.filter((text) => !texts.has(text))).toEqual([]);
    this.#owed = new Set([...entry.owed, ...this.#owed]);
    this.#settle(after);
    this.#next = entry.next;
    return redone;
  }
}
