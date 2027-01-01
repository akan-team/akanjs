import { dayjs, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, from, into } from "akanjs/document";
import { serve, ServiceModel } from "akanjs/service";
import { endpoint } from "../signal/endpoint";
import type { Guard, GuardScope } from "../signal/guard";
import { Public } from "../signal/guards";
import { internal } from "../signal/internal";
import { serverSignal } from "../signal/serverSignal";
import type { SignalContext } from "../signal/signalContext";
import { DatabaseSignal } from "../signal/signalRegistry";
import { slice } from "../signal/slice";
import { AkanLib } from "./akanLib";
import { AkanOption } from "./akanOption";

const SheetPlace = via((f) => ({ city: f(String), door: f.secret(String).optional() }));
ConstantRegistry.buildScalar("sheetPlace", SheetPlace, { SheetPlace });

const SheetInput = via((f) => ({
  title: f(String),
  body: f(String).optional(),
  count: f(Int, { default: 0 }),
  tags: f([String]),
  place: f(SheetPlace).optional(),
  due: f(Date).optional(),
  token: f.secret(String).optional(),
}));
const SheetObject = via(SheetInput, (f) => ({ slug: f(String).optional() }));
const SheetLight = via(SheetObject, ["title"] as const, () => ({}));
const SheetFull = via(SheetObject, SheetLight, () => ({}));
const SheetInsight = via(SheetFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) }));
export const sheetConstant = ConstantRegistry.buildModel(
  "sheet",
  SheetInput,
  SheetObject,
  SheetFull,
  SheetLight,
  SheetInsight,
  { SheetInput, SheetObject, SheetFull, SheetLight, SheetInsight },
);
export type Sheet = InstanceType<typeof SheetFull> & { id: string; slug?: string | null };
export type SheetData = Partial<Record<"title" | "body" | "count" | "tags" | "place" | "due" | "token", unknown>>;

class SheetFilter extends from(SheetFull, () => ({ query: {}, sort: {} })) {}
class SheetDoc extends by(SheetFull) {}
class SheetModel extends into(SheetDoc, SheetFilter, sheetConstant, () => ({})) {}
const sheetDatabase = DatabaseRegistry.buildModel(
  "sheet",
  SheetInput as unknown as DatabaseCls<InstanceType<typeof SheetInput>>,
  SheetDoc,
  SheetModel,
  SheetObject,
  SheetInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  SheetFilter,
);

/** What the update's guard and hook were handed, and what a test has them do. */
export const sheetSeen = {
  guarded: [] as SheetData[],
  hooked: [] as SheetData[],
  refuses: false,
  beforeWrite: null as (() => Promise<void>) | null,
  beforeCreate: null as (() => Promise<void>) | null,
  reset() {
    Object.assign(sheetSeen, { guarded: [], hooked: [], refuses: false, beforeWrite: null, beforeCreate: null });
  },
};

const plainOf = (value: unknown) => JSON.parse(JSON.stringify(value ?? null)) as SheetData;

class CanEditSheet implements Guard {
  static name = "CanEditSheet";
  static scope: GuardScope = "resource";
  canPass(context: SignalContext) {
    sheetSeen.guarded.push(plainOf(context.args[1]));
    return !sheetSeen.refuses;
  }
}
class SheetService extends serve(sheetDatabase, () => ({})) {
  override async _preCreate<Data>(data: Data) {
    await sheetSeen.beforeCreate?.();
    return data;
  }
  override async _preUpdate(_id: string, data: Partial<SheetDoc>) {
    sheetSeen.hooked.push(plainOf(data));
    await sheetSeen.beforeWrite?.();
    return { ...data, slug: `${String(data.title).toLowerCase()}/${String(data.count)}` };
  }
}
const sheetServiceModel = ServiceModel.fromModel(SheetService, sheetConstant, sheetDatabase);
class SheetInternal extends internal(sheetServiceModel, () => ({})) {}
class SheetEndpoint extends endpoint(sheetServiceModel, () => ({})) {}
class SheetSlice extends slice(
  sheetServiceModel,
  { guards: { root: Public, get: Public, create: CanEditSheet, update: CanEditSheet, remove: Public } },
  () => ({}),
) {}
class SheetServerSignal extends serverSignal(SheetEndpoint, SheetInternal) {}
export const sheetSignal = new DatabaseSignal(SheetInternal, SheetEndpoint, SheetSlice, SheetServerSignal);

export const createSheetLib = () =>
  new AkanLib("sheetTest", {
    databases: [{ constant: sheetConstant, database: sheetDatabase, service: sheetServiceModel, signal: sheetSignal }],
    services: [],
    scalars: [],
    option: new AkanOption(),
  });

export const firstSheet = {
  title: "Plan",
  body: "first",
  count: 1,
  tags: ["a"],
  place: { city: "Seoul", door: "4417" },
  due: dayjs("2026-01-01T00:00:00.000Z"),
  token: "kept",
};
