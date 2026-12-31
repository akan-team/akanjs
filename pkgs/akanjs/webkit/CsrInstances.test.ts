import { beforeEach, describe, expect, jest, test } from "bun:test";
import type { Location } from "akanjs/client";
import { CsrInstances } from "./CsrInstances";

const at = (entryId: string, pageState: object = { remount: false }, path = "/room/:id") =>
  ({
    ...{ href: `${path}?at=${entryId}`, pathname: path.replace(":id", entryId) },
    ...{ entryId, pathRoute: { path, pageState } },
  }) as unknown as Location;
const drew = (...locations: Location[]) => CsrInstances.drew(locations.map((location) => ({ location })));
const drawnInPlace = { isInPlace: true, isDrawn: true };
const undrawnInPlace = { isInPlace: true, isDrawn: false };
const slid = { isInPlace: false, isDrawn: true };

describe("the address an instance shows, on a page that stays mounted (`remount: false`)", () => {
  let [a, b, c, home] = [] as unknown as Location[];
  let round = 0;
  beforeEach(() => {
    round += 1;
    [a, b, c] = ["a", "b", "c"].map((id) => at(`${id}${round}`)) as [Location, Location, Location];
    home = at(`home${round}`, {}, "/home");
    CsrInstances.finishTurn();
    drew(a);
  });

  test("is one alone: handed to the next address, it leaves the one before without any", () => {
    expect([CsrInstances.keyOf(a), CsrInstances.isVacant(a), CsrInstances.isVacant(b)]).toEqual([
      a.entryId,
      false,
      true,
    ]);
    CsrInstances.land(a, b, drawnInPlace);
    expect([CsrInstances.keyOf(b), CsrInstances.isVacant(b), CsrInstances.isVacant(a)]).toEqual([
      a.entryId,
      false,
      true,
    ]);
    expect(CsrInstances.keyOf(a)).not.toBe(a.entryId);
  });

  test("stays the one gone back from until the one gone back to is drawn", () => {
    CsrInstances.land(a, b, drawnInPlace);
    CsrInstances.land(b, a, undrawnInPlace);
    expect([CsrInstances.shownAt(a), CsrInstances.isTurningTo(a), CsrInstances.keyOf(b)]).toEqual([b, true, a.entryId]);
    expect(CsrInstances.shownAt(home)).toBe(home);
    CsrInstances.finishTurn();
    expect([CsrInstances.shownAt(a), CsrInstances.isTurningTo(a), CsrInstances.keyOf(a)]).toEqual([
      a,
      false,
      a.entryId,
    ]);
    expect(CsrInstances.isVacant(b)).toBe(true);
  });

  test("goes from the one on screen to a third pressed meanwhile, past the one never drawn", () => {
    CsrInstances.land(a, b, drawnInPlace);
    CsrInstances.land(b, a, undrawnInPlace);
    CsrInstances.land(a, c, drawnInPlace);
    expect([CsrInstances.turn, CsrInstances.keyOf(c)]).toEqual([null, a.entryId]);
    expect([a, b, c].map((location) => CsrInstances.isVacant(location))).toEqual([true, true, false]);
  });

  test("is given to no address the visitor has left for another page before it was drawn", () => {
    CsrInstances.land(a, b, drawnInPlace);
    CsrInstances.land(b, a, undrawnInPlace);
    CsrInstances.land(a, home, slid);
    expect([CsrInstances.turn, CsrInstances.isVacant(a), CsrInstances.keyOf(b)]).toEqual([null, true, a.entryId]);
  });

  test("lets the one gone back from write its own address nowhere, until all it asked for has come", () => {
    jest.useFakeTimers();
    const writes = [
      [b, { shallow: true }, true],
      [b, { shallow: true }, false],
      [b, {}, true],
      [b, {}, false],
      [a, { shallow: true }, true],
      [c, {}, true],
    ] as const;
    const ask = () => {
      for (const [, options] of writes) CsrInstances.asked(options);
    };
    const refused = () =>
      writes.map(([to, options, isReplacedBySelf]) => CsrInstances.hasLeft(to, { options, isReplacedBySelf }));
    const own = [true, true, true, false, false, false];
    CsrInstances.land(a, b, drawnInPlace);
    drew(b);
    CsrInstances.show(b);
    jest.advanceTimersByTime(50);
    CsrInstances.land(b, a, undrawnInPlace);
    ask();
    expect([refused(), CsrInstances.isLeaving]).toEqual([own, true]);
    CsrInstances.finishTurn();
    drew(a, b);
    jest.advanceTimersByTime(50);
    expect([refused(), CsrInstances.isLeaving]).toEqual([own, true]);
    drew(a);
    expect([refused(), CsrInstances.isLeaving]).toEqual([own, true]);
    //? What the one gone back to asks for by a `replace` is its own to ask.
    CsrInstances.show(a);
    ask();
    expect(refused()).toEqual([true, true, false, false, false, false]);
    jest.advanceTimersByTime(50);
    expect([refused(), CsrInstances.isLeaving]).toEqual([writes.map(() => false), false]);
    jest.useRealTimers();
  });

  test("does not change with a page that slides, nor with one that has an instance of its own", () => {
    CsrInstances.land(a, b, slid);
    expect([CsrInstances.keyOf(a), CsrInstances.keyOf(b)]).toEqual([a.entryId, b.entryId]);
    drew(a, b);
    CsrInstances.land(b, a, drawnInPlace);
    expect([CsrInstances.keyOf(a), CsrInstances.keyOf(b)]).toEqual([a.entryId, b.entryId]);
    CsrInstances.land(a, at(`x${round}`, { remount: false }, "/other/:id"), drawnInPlace);
    expect(CsrInstances.keyOf(a)).toBe(a.entryId);
  });

  test("is not given by a page drawn ahead", () => {
    CsrInstances.drew([{ location: a }, { location: b, isAhead: true }]);
    expect(CsrInstances.isVacant(b)).toBe(true);
  });

  test("is left to a page without the option, to one with `cache: true` and to one of no entry", () => {
    const others = [at("today", {}), at("yes", { remount: true }), at("kept", { remount: false, cache: true })];
    for (const other of [...others, { ...a, entryId: undefined } as Location]) {
      expect([CsrInstances.stays(other), CsrInstances.isVacant(other)]).toEqual([false, false]);
      expect(CsrInstances.takesOver(a, other)).toBe(false);
    }
  });

  test("is remembered for as many entries as a browser goes back over, and no more", () => {
    CsrInstances.land(a, b, drawnInPlace);
    for (let idx = 0; idx < 100; idx += 1) CsrInstances.land(at(`from${idx}`), at(`to${idx}`), drawnInPlace);
    expect(CsrInstances.keyOf(b)).toBe(b.entryId);
    expect(CsrInstances.keyOf(at("to99"))).toBe("from99");
  });
});
