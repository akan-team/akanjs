import { type Dayjs, dayjs, enumOf, Float, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import type { PlanField, PlanValue, Row } from "./formPlan.fixture";
import { blank, type Fields, seeds, type Stored } from "./formPlanModel.fixture";

export const planModel = "planVisit";
let codes = 0;

export class PlanKind extends enumOf("planKind", ["visit", "call", "mail"] as const) {}
const Stay = via((f) => ({ city: f(String, { default: "Seoul" }), nights: f(Int, { default: 1 }) }));
ConstantRegistry.buildScalar("planStay", Stay, {});

const PlaceInput = via((f) => ({ name: f(String) }));
const PlaceObject = via(PlaceInput, () => ({}));
const PlaceLight = via(PlaceObject, ["name"] as const, () => ({}));
const PlaceFull = via(PlaceObject, PlaceLight, () => ({}));
const PlaceInsight = via(PlaceFull, (f) => ({ count: f(Int, { default: 0 }) }));
ConstantRegistry.buildModel("planPlace", PlaceInput, PlaceObject, PlaceFull, PlaceLight, PlaceInsight, {});

const FileInput = via((f) => ({ url: f(String), status: f(String) }));
const FileObject = via(FileInput, () => ({}));
const FileLight = via(FileObject, ["url", "status"] as const, () => ({}));
export const FileFull = via(FileObject, FileLight, () => ({}));
const FileInsight = via(FileFull, (f) => ({ count: f(Int, { default: 0 }) }));
ConstantRegistry.buildModel("planFile", FileInput, FileObject, FileFull, FileLight, FileInsight, {});

const VisitInput = via((f) => ({
  title: f(String),
  memo: f(String).optional(),
  note: f(String, { default: "" }),
  count: f(Int, { default: 0 }),
  score: f(Float).optional(),
  day: f(Date),
  leftOn: f(Date).optional(),
  kind: f(PlanKind, { default: "visit" }),
  isOpen: f(Boolean, { default: false }),
  tags: f([String]),
  stay: f(Stay),
  stops: f([Stay]),
  place: f(PlaceLight).optional(),
  photo: f(FileFull).optional(),
  photos: f([FileFull]),
  code: f(String, { default: () => `code ${++codes}` }),
  pin: f.secret(String).optional(),
}));
const VisitObject = via(VisitInput, () => ({}));
const VisitLight = via(VisitObject, ["title"] as const, () => ({}));
export const VisitFull = via(VisitObject, VisitLight, () => ({}));
export const VisitInsight = via(VisitFull, (f) => ({ count: f(Int, { default: 0 }) }));
export const visitConstant = ConstantRegistry.buildModel(
  planModel,
  VisitInput,
  VisitObject,
  VisitFull,
  VisitLight,
  VisitInsight,
  {},
);

interface StayValue {
  city: string;
  nights: number;
}
/** A visit as a form, a request or a record holds it. */
export interface Visit {
  title: string;
  memo: string | null;
  note: string;
  count: number | null;
  score: number | null;
  day: Dayjs;
  leftOn: Dayjs | null;
  kind: PlanKind["value"];
  isOpen: boolean;
  tags: string[];
  stay: StayValue;
  stops: StayValue[];
  place: { id: string } | string | null;
  photo: { id: string } | string | null;
  photos: ({ id: string } | string)[];
  pin: string | null;
  code: string;
}

export const idOf = (name: string) => Buffer.from(name.padEnd(12, "_")).toString("hex").slice(0, 24);
export const nameOfId = (id: string) => Buffer.from(id, "hex").toString().replace(/_+$/, "");

const dayText = (day: Dayjs | string | null | undefined) => {
  if (!day) return null;
  return dayjs(day).valueOf() === -1 ? "unset" : dayjs(day).format("YYYY-MM-DD");
};
const refText = (ref: Visit["place"] | undefined) => {
  const id = typeof ref === "string" ? ref : ref?.id;
  return id ? nameOfId(id) : null;
};
const numberOf = (value: number | null | undefined) => (Number.isNaN(value) ? null : (value ?? null));
const stayOf = ({ city, nights }: StayValue) => ({ city, nights });

export const fieldsOf = (visit: Visit): Fields => ({
  title: visit.title,
  memo: visit.memo || null,
  note: visit.note,
  count: numberOf(visit.count),
  score: numberOf(visit.score),
  day: dayText(visit.day),
  leftOn: dayText(visit.leftOn),
  kind: visit.kind,
  isOpen: visit.isOpen,
  tags: [...visit.tags],
  stay: stayOf(visit.stay),
  stops: visit.stops.map(stayOf),
  place: refText(visit.place),
  photo: refText(visit.photo),
  photos: visit.photos.map(refText),
  pin: visit.pin || null,
  code: visit.code,
});

const at = Date.parse("2026-01-01T00:00:00Z");
const stampsOf = (version: number) => ({
  createdAt: dayjs(at),
  updatedAt: dayjs(at + version * 1_000),
  removedAt: null,
});
export const fileOf = (name: string) => ({ id: idOf(name), url: `/f/${name}`, status: "active", ...stampsOf(0) });
const placeOf = (name: string) => ({ id: idOf(name), name, ...stampsOf(0) });
const dayOf = (day: unknown) => (typeof day === "string" && day !== "unset" ? dayjs(`${day}T00:00:00`) : null);

/** What a setter of the form, or the server, is given for the fields. */
export const heldOf = (fields: Partial<Fields>): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(fields).map(([field, value]) => {
      if (field === "day" || field === "leftOn") return [field, dayOf(value)];
      if (field === "place") return [field, typeof value === "string" ? placeOf(value) : null];
      if (field === "photo") return [field, typeof value === "string" ? fileOf(value) : null];
      if (field === "photos") return [field, Array.isArray(value) ? value.map(fileOf) : []];
      return [field, value];
    }),
  );
export const wireOf = (row: string, { fields, version }: Stored): object =>
  JSON.parse(JSON.stringify({ ...heldOf(fields), pin: undefined, id: idOf(row), ...stampsOf(version) }));
export const fullOf = (row: string, stored: Stored) => new VisitFull(wireOf(row, stored));

/** One object for each button and page, as an app that names it once has it. */
export const heldSeeds = Object.fromEntries(Object.entries(seeds).map(([by, seed]) => [by, heldOf(seed)]));

export const firstFieldsOf = (row: Row) => ({
  title: `Visit ${row}`,
  ...(row === "a" ? { memo: "Memo a" } : {}),
  day: "2026-02-01",
  tags: [row],
  code: `code ${row}`,
});

export const newValueOf = (field: PlanField, serial: number): unknown => {
  const stay = { city: `city ${serial}`, nights: serial };
  const day = String(serial).padStart(2, "0");
  const values: Record<PlanField, unknown> = {
    title: `title ${serial}`,
    memo: `memo ${serial}`,
    note: `note ${serial}`,
    count: 100 + serial,
    score: serial + 0.5,
    day: `2026-03-${day}`,
    leftOn: `2026-04-${day}`,
    kind: ["visit", "call", "mail"][serial % 3],
    isOpen: serial % 2 === 1,
    tags: [`tag ${serial}`],
    stay,
    stops: [stay, { city: "last", nights: 1 }],
    place: `place ${serial}`,
    photo: `photo ${serial}`,
    photos: [`photo ${serial}`],
    pin: `pin ${serial}`,
  };
  return values[field];
};
export const typedOf = (field: PlanField, to: PlanValue, openedWith: Fields): unknown => {
  if (to === "own") return openedWith[field];
  if (to !== "empty") return newValueOf(field, to);
  if (field === "count") return null;
  return field === "stay" ? { city: "", nights: 0 } : blank[field];
};
