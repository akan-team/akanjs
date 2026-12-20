import {
  Any,
  Binary,
  type Cls,
  type Dayjs,
  dayjs,
  DEFAULT_VALUE,
  EXAMPLE_VALUE,
  type FIELD_META,
  Float,
  ID,
  Int,
  type PrimitiveScalar,
  Upload,
} from "akanjs/base";
import { randomPick, randomPicks } from "akanjs/common";
import {
  type BaseObject,
  type ConstantCls,
  type ConstantField,
  type DocumentModel,
  type FieldObject,
  FieldPlan,
  type FieldPlanEntry,
  type FieldPreset,
  freshPrimitiveValue,
} from "akanjs/constant";
import Chance from "chance";

const chance = new Chance();

export const sample = Object.assign(chance, {
  dayjs: (opt?: {
    string?: boolean | undefined;
    american?: boolean | undefined;
    year?: number | undefined;
    month?: number | undefined;
    day?: number | undefined;
    min?: Dayjs | undefined;
    max?: Dayjs | undefined;
  }) => dayjs(chance.date({ ...opt, min: opt?.min?.toDate(), max: opt?.max?.toDate() })),
  pick: randomPick,
  picks: randomPicks,
});

const textLengthOf = (field: ConstantField, length: number) =>
  Math.max(field.minlength ?? 0, Math.min(field.maxlength ?? length, length));

const getFieldTypeExample: { [key in FieldPreset]: (field: ConstantField) => any } = {
  email: () => sample.email(),
  password: (field) => sample.string({ length: textLengthOf(field, 8) }),
  url: () => sample.url(),
};

const scalarSampleMap = new Map<PrimitiveScalar, () => any>([
  [ID, () => sample.hash({ length: 24 })],
  [Int, () => sample.integer({ min: -10000, max: 10000 })],
  [Float, () => sample.floating({ min: -10000, max: 10000 })],
  [String, () => sample.string({ length: 100 })],
  [Boolean, () => sample.bool()],
  [Date, () => sample.dayjs()],
  [Upload, () => "FileUpload"],
  [Binary, () => new Uint8Array([0, 1, 2])],
  [Any, () => ({})],
]);
const getPrimitiveSample = (ref: Cls, field: ConstantField) => {
  if (field.type) return getFieldTypeExample[field.type](field) as string;
  if (typeof field.min === "number") return field.min;
  if (typeof field.max === "number") return field.max;
  if ((ref as Cls) === String && !field.arrDepth) return sample.string({ length: textLengthOf(field, 100) });
  const sampler = scalarSampleMap.get(ref);
  return (sampler ? sampler() : primitiveSampleOf(ref as unknown as typeof PrimitiveScalar)) as string | null;
};

// An unlisted primitive samples its own example, parsed as an argument would be, so a required field still purifies.
const primitiveSampleOf = (primitive: typeof PrimitiveScalar) => {
  const example = primitive[EXAMPLE_VALUE];
  if (example === null || example === undefined) return freshPrimitiveValue(primitive[DEFAULT_VALUE]) ?? null;
  return primitive._parse(freshPrimitiveValue(example) as never);
};

const sampleItem = ({ field, primitive }: FieldPlanEntry): any => {
  if (field.enum) return randomPick([...field.enum.values]);
  if (primitive) return getPrimitiveSample(field.modelRef, field);
  return sampleModel(field.modelRef);
};

const makeSample = (entry: FieldPlanEntry): any => {
  const { default: declared } = entry.field;
  if (declared) return typeof declared === "function" ? (declared as () => object)() : (declared as object);
  return sampleItem(entry);
};

const sampleList = (entry: FieldPlanEntry, arrDepth: number): any =>
  entry.isRelationRef
    ? []
    : Array.from({ length: entry.field.minlength ?? 0 }, () =>
        arrDepth > 1 ? sampleList(entry, arrDepth - 1) : sampleItem(entry),
      );

const sampleModel = (modelRef: { [FIELD_META]: FieldObject }) =>
  Object.fromEntries(
    FieldPlan.of(modelRef).entries.map((entry) => [
      entry.key,
      entry.arrDepth ? sampleList(entry, entry.arrDepth) : entry.isRelationRef ? null : makeSample(entry),
    ]),
  );

export type SampleOf<Model> = DocumentModel<{
  [K in keyof Model as Model[K] extends BaseObject ? never : K]: NonNullable<Model[K]>;
}>;
export const sampleOf = <Model, FieldObj extends FieldObject>(modelRef: ConstantCls<Model, FieldObj>) =>
  sampleModel(modelRef) as SampleOf<Model>;
