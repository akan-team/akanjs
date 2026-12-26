import { Database } from "bun:sqlite";
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import path from "node:path";
import { until } from "../../../pkgs/akanjs/test/until";
import type { SideName } from "./Side";
import { TwoSides } from "./TwoSides";

setDefaultTimeout(60_000);

describe.if(TwoSides.areBuilt)("this tree after the last release, and the last release after it", () => {
  let sides: TwoSides;
  afterEach(async () => await sides?.close());

  const stop = { place: "gate", at: "2026-01-02T03:04:05.678Z", weights: { kg: 3 }, note: null };
  const jobsOf = async () => (await sides.said(/^job/)).map(({ side, what }) => `${what} ran on ${side}`);

  test("Postgres: the old one writes while the new one starts, and starts again over what the new one wrote", async () => {
    sides = await TwoSides.open("cluster");
    const schema = async () => {
      const dump = await sides.postgres.run("pg_dump", "-U", "akan", "-d", "akan", "--schema-only", "--no-owner");
      return dump.split("\n").filter((line) => line && !/^(?:--|\\|SET|SELECT)/.test(line));
    };
    await sides.old.start();
    const added = ["before"];
    await sides.addParcel("old", "before", "shelf");
    const before = await schema();
    const starting = sides.new.start();
    let isUp = false;
    void starting.then(() => {
      isUp = true;
    });
    while (!isUp) {
      const title = `while it starts ${added.length}`;
      await sides.addParcel("old", title, "shelf");
      added.push(title);
      await Bun.sleep(25);
    }
    await starting;
    expect(await sides.titlesOn("new", "shelf")).toEqual(added.toSorted());
    await sides.addParcel("new", "of the new one", "later");
    expect(await schema()).toEqual(before);

    await Promise.all([sides.old.stop(), sides.new.stop()]);
    await sides.old.start();
    expect(await schema()).toEqual(before);
    expect(await sides.titlesOn("old", "later")).toEqual(["of the new one"]);
    const { data } = await sides.ask<unknown[]>("old", "parcel/parcelListNamed?text=one");
    expect(data).toHaveLength(1);
  });

  test("SQLite: each opens the file the other one wrote, and both work on it at once", async () => {
    sides = await TwoSides.open("single");
    const schema = () => {
      const folder = path.join(sides.folder, "data");
      return [...new Bun.Glob("**/*.db").scanSync(folder)].sort().flatMap((file) => {
        const db = new Database(path.join(folder, file), { readonly: true });
        const rows = db.query("select sql from sqlite_master where sql is not null order by name").all();
        db.close();
        return [file, ...rows];
      });
    };
    //? One job runs at once, and one is still waiting when the side that queued it stops.
    const work = async (on: SideName, run: string) => {
      await sides.addParcel(on, run, "shelf");
      await sides.ask(on, "parcel/keepStop", { name: run, stop });
      for (const [name, delay] of [
        ["now", null],
        ["later", 4_000],
      ] as const) {
        const job = { name: `${run} ${name}`, stop, at: stop.at, delay };
        expect((await sides.ask(on, "parcel/carry", job)).status).toBe(200);
      }
      await until(async () => (await jobsOf()).some((job) => job.startsWith(`job ${run} now`)));
    };
    const holds = async (on: SideName, runs: string[]) => {
      expect(await sides.titlesOn(on, "shelf")).toEqual(runs.toSorted());
      for (const run of runs) expect((await sides.ask(on, `parcel/keptStop/${run}`)).data).toMatchObject(stop);
      expect((await sides.ask<unknown[]>(on, "parcel/parcelListNamed?text=run")).data).toHaveLength(runs.length);
    };

    await sides.old.start();
    await work("old", "run 1");
    await sides.old.stop();
    const before = schema();

    await sides.new.start();
    await holds("new", ["run 1"]);
    await until(async () => (await jobsOf()).includes("job run 1 later ran on new"), 15_000);
    await work("new", "run 2");
    await sides.new.stop();
    expect(schema()).toEqual(before);

    await sides.old.start();
    await holds("old", ["run 1", "run 2"]);
    await until(async () => (await jobsOf()).includes("job run 2 later ran on old"), 15_000);
    expect(schema()).toEqual(before);

    await sides.new.start();
    await Promise.all([work("old", "run 3"), work("new", "run 4")]);
    for (const on of ["old", "new"] as const) await holds(on, ["run 1", "run 2", "run 3", "run 4"]);
    await until(async () => (await jobsOf()).filter((job) => / later /.test(job)).length === 4, 15_000);
    expect((await jobsOf()).toSorted().map((job) => job.split(" ran ")[0] ?? "")).toEqual(
      [1, 2, 3, 4].flatMap((run) => [`job run ${run} later`, `job run ${run} now`]),
    );
  });
});
