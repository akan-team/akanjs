import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { until } from "../../../pkgs/akanjs/test/until";
import { Person } from "./Person";
import { otherSide, type SideName } from "./Side";
import { SideSocket } from "./SideSocket";
import { type Row, TwoSides } from "./TwoSides";

setDefaultTimeout(60_000);

const at = "2026-01-02T03:04:05.678Z";
const weights = { kg: 3, lb: 7 };
const directions: [SideName, SideName][] = [
  ["old", "new"],
  ["new", "old"],
];

describe.if(TwoSides.areBuilt)("the last release and this tree over one Postgres and one Redis", () => {
  let sides: TwoSides;

  beforeAll(async () => {
    sides = await TwoSides.open("cluster");
    await sides.startBoth();
  });
  afterAll(async () => await sides?.close());

  //? Either side's worker takes a job, so some are queued until one of them ran on the other side.
  const ranAcross = async (from: SideName, to: SideName, what: string, queue: () => Promise<unknown>) =>
    await until(async () => {
      await queue();
      return (await sides.said(new RegExp(`^job ${what} from ${from}$`))).find(({ side }) => side === to);
    }, 20_000);

  test.each(directions)("a job queued by the %s one brings the %s one what it was given", async (from, to) => {
    const carry = async (what: string, note: { note?: null }) =>
      await ranAcross(from, to, what, async () => {
        const stop = { place: "gate", at, weights, ...note };
        const { status } = await sides.ask(from, "parcel/carry", {
          name: `${what} from ${from}`,
          stop,
          at,
          delay: null,
        });
        expect(status).toBe(200);
      });
    for (const said of [await carry("null", { note: null }), await carry("left out", {})]) {
      const [stop, stops, ...rest] = said.value as [Row, Row[], ...unknown[]];
      const day = `Dayjs ${at}`;
      expect(rest).toEqual([day, "sent", 7, "Bytes 104,105", null]);
      expect(stop).toMatchObject({ place: "gate", at: day, note: null });
      expect(stops).toEqual([stop]);
      //? 4.0.2 queued every `Map` as `{}`, and hands its own code an object where the field is a `Map`.
      if (to === "old" && !TwoSides.isReleasedAfter("4.0.2")) expect(stop.weights).toEqual(weights);
      else if (from === "new" || TwoSides.isReleasedAfter("4.0.2")) expect(stop.weights).toEqual({ Map: weights });
    }
    const photo = await ranAcross(from, to, "photo", async () => {
      expect((await sides.ask(from, "parcel/carryPhoto", { name: `photo from ${from}` })).status).toBe(200);
    });
    expect(photo.value).toMatchObject([{ filename: "photo.png", imageSize: [4, 3], size: 12, status: "uploading" }]);
  });

  test.each(directions)("who signed in on the %s one is signed in on the %s one", async (here, there) => {
    const person = await Person.signUp(sides, here);
    expect(await person.isKnownTo(there)).toBe(true);
    for (const on of [there, here, there, here]) {
      expect(await person.refresh(on)).toBe(200);
      expect(await person.isKnownTo(otherSide[on])).toBe(true);
    }
    expect(await Promise.all([person.refresh(here), person.refresh(there)])).toEqual([200, 200]);
    expect(await person.isKnownTo(here)).toBe(true);

    const socket = await SideSocket.open(sides[here], person);
    await person.signOut(there);
    await until(() => socket.closedWith === 4401);
    expect(await person.isKnownTo(here)).toBe(false);
    await person.signIn(there);
    expect(await person.isKnownTo(here)).toBe(true);
  });

  test("a desktop app that registered for push stays in an account the old one writes", async () => {
    const person = await Person.signUp(sides, "new");
    const tokenOf = (more: object) => ({ sessionId: null, updatedAt: at, token: crypto.randomUUID(), ...more });
    const add = async (on: SideName, deviceToken: object) =>
      (await person.ask(on, "user/addNotiDeviceTokenOfSelf", { deviceToken })).status;
    const token = new Bun.CryptoHasher("sha256").update(crypto.randomUUID()).digest("hex");
    expect(await add("new", tokenOf({ token, provider: "akan", platform: "macos", deviceId: "desk" }))).toBe(200);
    expect(await add("old", tokenOf({ provider: "fcm", platform: "web", deviceId: "tab" }))).toBe(200);
    expect(await person.isKnownTo("old")).toBe(true);

    const query = `select _doc->'notiInfo'->'deviceTokens' from "user" where id = '${person.id}'`;
    const kept = JSON.parse(await sides.postgres.run("psql", "-U", "akan", "-d", "akan", "-Atc", query)) as Row[];
    expect(kept.map(({ provider, platform }) => `${provider} ${platform}`).sort()).toEqual(["akan macos", "fcm web"]);
  });

  test.each(directions)(
    "what the %s one tells a room or a live list reaches a page on the %s one",
    async (from, to) => {
      const socket = await SideSocket.open(sides[to]);
      const room = `room of ${from}`;
      socket.listen("heardStop", [room]);
      socket.listen("parcelLiveOnShelf", [room]);
      await Bun.sleep(500);
      const stop = { place: room, at, weights, note: null };
      expect((await sides.ask(from, "parcel/tellStop", { room, stop })).status).toBe(200);
      const heard = async (what: unknown) =>
        await until(() => socket.heard.some((one) => Bun.deepMatch(what as object, one)));
      await heard(stop);
      const { id } = await sides.addParcel(from, "live", room);
      await until(() => JSON.stringify(socket.heard).includes(id));
      socket.close();
    },
  );

  test.each(directions)("what the %s one keeps and counts is there for the %s one", async (here, there) => {
    const { data: countBefore } = await sides.ask<number>(there, "parcel/keptCount");
    for (const note of ["n", null]) {
      const stop = { place: here, at, weights, note };
      expect((await sides.ask(here, "parcel/keepStop", { name: here, stop })).status).toBe(200);
      expect((await sides.ask(there, `parcel/keptStop/${here}`)).data).toMatchObject(stop);
    }
    expect((await sides.ask<number>(there, "parcel/keptCount")).data).toBe(countBefore + 2);

    const { id } = await sides.addParcel(here, "bumped", "bumps");
    const bumps = Array.from({ length: 20 }, (_, n) => sides.ask(n % 2 ? here : there, `parcel/bumpParcel/${id}`, {}));
    expect((await Promise.all(bumps)).map(({ status }) => status)).toEqual(bumps.map(() => 200));
    expect((await sides.ask(there, `parcel/parcel/${id}`)).data.count).toBe(20);
  });

  test.each(directions)("a cached answer of the %s one breaks no call of the %s one", async (here, there) => {
    for (const on of [here, there, here, there, there]) {
      const { status, data } = await sides.ask(on, `parcel/cachedStop/${here}`);
      expect(status).toBe(200);
      expect(data).toMatchObject({ place: expect.stringContaining(`${here} by`), weights: { kg: 3 } });
    }
  });

  test("a caller has one rate limit on both", async () => {
    const statuses: number[] = [];
    for (let n = 0; n < 14; n += 1)
      statuses.push((await sides.ask(n % 2 ? "old" : "new", "parcel/limitedParcel")).status);
    expect(statuses).toEqual([...Array<number>(10).fill(200), ...Array<number>(4).fill(429)]);
  });

  test.each(directions)(
    "a call done on the %s one is not done again on the %s one under its key",
    async (here, there) => {
      const person = await Person.signUp(sides, here);
      const title = `once on ${here}`;
      const under = async (key: string, on: SideName, by?: Person) => {
        const headers = { "idempotency-key": key };
        const { status, data } = await (by ?? sides).ask(on, "parcel/addParcelOnce", { title }, headers);
        return { status, said: data.error ?? data.id };
      };
      const key = crypto.randomUUID();
      const first = await under(key, here, person);
      expect(first.status).toBe(200);
      expect(await under(key, there, person)).toEqual(first);
      expect(await under(key, here, person)).toEqual(first);

      const guestKey = crypto.randomUUID();
      expect((await under(guestKey, here)).status).toBe(200);
      expect(await under(guestKey, there)).toEqual({ status: 409, said: "base.error.alreadyDone" });

      const sameKey = crypto.randomUUID();
      const atOnce = await Promise.all([here, there, here, there].map(async (on) => await under(sameKey, on)));
      expect(atOnce.filter(({ status }) => status === 200)).toHaveLength(1);
      expect(await sides.titlesOn(there, "once")).toEqual(expect.arrayContaining([title, title, title]));
      expect((await sides.titlesOn(there, "once")).filter((one) => one === title)).toHaveLength(3);
    },
  );

  test("one of them runs an interval, and the other takes over when it stops", async () => {
    const ticksOf = async (side: SideName) => (await sides.said(/^interval$/)).filter((said) => said.side === side);
    await until(async () => (await sides.said(/^interval$/)).length > 2, 10_000);
    const led = (await sides.said(/^interval$/)).at(-1)?.side as SideName;
    for (const leader of [led, otherSide[led]]) {
      const next = otherSide[leader];
      const { length } = await ticksOf(next);
      await sides[leader].stop();
      await until(async () => (await ticksOf(next)).length > length + 1, 40_000);
      await sides[leader].start();
    }
    const times = (await sides.said(/^interval$/)).map(({ value }) => Number(value)).sort((a, b) => a - b);
    const gaps = times.slice(1).map((time, n) => time - (times[n] ?? 0));
    expect(Math.min(...gaps)).toBeGreaterThan(500);
  });

  test.each(directions)(
    "a migration the %s one applied is applied for the %s one, which takes it back",
    async (here, there) => {
      const id = "202612270000_loft";
      await sides.addParcel(here, `of ${here}`, "attic");
      await sides.addParcel(there, `of ${there}`, "attic");
      const { length } = await sides.titlesOn(here, "attic");
      expect(await sides.ops(there, "migrate", "list")).toContain(`pending  ${id}`);
      await sides.ops(here, "migrate", "apply", id);
      expect(await sides.ops(there, "migrate", "list")).toContain(`applied  ${id}`);
      expect(await sides.titlesOn(there, "loft")).toHaveLength(length);
      await sides.ops(there, "migrate", "rollback", id);
      expect(await sides.ops(here, "migrate", "list")).toContain(`pending  ${id}`);
      expect(await sides.titlesOn(here, "attic")).toHaveLength(length);
    },
  );
});
