import { EXAMPLE_VALUE, ID, type PrimitiveScalar } from "akanjs/base";
import { capitalize, crudEndpointsOf, Logger, sliceNames } from "akanjs/common";
import { type ConstantCls, ConstantRegistry, FieldPlan } from "akanjs/constant";
import type { SerializedArg, SerializedSignal } from "akanjs/signal";
import { sampleOf, until } from "akanjs/test";

type Call = (...args: unknown[]) => unknown;

export interface Heard {
  answer?: unknown;
  refusal?: string;
}

export interface MountedCall {
  key: string;
  kind: "read" | "write" | "room";
  guards: string[];
  args: Pick<SerializedArg, "name" | "refName" | "modelType" | "arrDepth" | "nullable" | "oneOf">[];
  handle: string;
}

const roomFailure = "WebSocket message process failed ";
const roomFailures: string[] = [];
Logger.addSink(
  ({ record }) => {
    if (record.message.startsWith(roomFailure)) roomFailures.push(record.message.slice(roomFailure.length));
  },
  { minLevel: "warn" },
);

const verbs = { get: "getGuards", create: "createGuards", update: "updateGuards", remove: "removeGuards" } as const;

const callsOf = (refName: string, signal: SerializedSignal): MountedCall[] => {
  const endpoints = Object.entries(signal.endpoint).map(([key, { type, args, guards = [] }]): MountedCall => {
    if (type === "pubsub") return { key, kind: "room", guards, args, handle: `subscribe${capitalize(key)}` };
    return { key, kind: type === "query" ? "read" : type === "message" ? "room" : "write", guards, args, handle: key };
  });
  if (!signal.slice) return endpoints;
  const crud = crudEndpointsOf(refName).map(({ key, verb, type, args }): MountedCall => ({
    key,
    kind: type === "query" ? "read" : "write",
    guards: signal[verbs[verb]] ?? signal.cruGuards ?? [],
    args: args.map(({ name, of }) =>
      of === "id" ? { name, refName: "ID" } : { name, refName, modelType: "input" as const },
    ),
    handle: key,
  }));
  const lists = Object.entries(signal.slice).flatMap(([suffix, { args, guards = [], live }]): MountedCall[] => {
    const names = sliceNames(refName, suffix).endpoint;
    const read = (key: string): MountedCall => ({ key, kind: "read", guards, args, handle: key });
    const room: MountedCall = { key: names.live, kind: "room", guards, args, handle: names.subscribeLive };
    return [read(names.list), read(names.insight), ...(live ? [room] : [])];
  });
  return [...endpoints, ...crud, ...lists];
};

export const listMountedCalls = (signals: { [refName: string]: SerializedSignal }) =>
  Object.entries(signals)
    .flatMap(([refName, signal]) => callsOf(refName, signal))
    .filter(({ guards }) => guards.length && !guards.includes("None"));

export const bodyOf = (modelRef: ConstantCls, id: string) => {
  const required = FieldPlan.of(modelRef).entries.filter(({ field, arrDepth }) => !arrDepth && !field.nullable);
  const body: { [field: string]: unknown } = { ...sampleOf(modelRef) };
  for (const { key, field, isRelationRef } of required)
    if (isRelationRef || (field.modelRef as unknown) === ID) body[key] = id;
  return body;
};

// `known` names an argument for every call, or for one call as `<call>.<argument>`.
export const argsFor = ({ key, args }: MountedCall, known: { [name: string]: unknown; userId: string }) => {
  const plain: { [refName: string]: () => unknown } = {
    String: () => "text",
    Int: () => 1,
    Float: () => 1,
    Boolean: () => true,
    Date: () => new Date(),
    Any: () => ({}),
    Binary: () => new Uint8Array([1]),
    Upload: () => new File(["text"], "note.txt", { type: "text/plain" }),
  };
  const sampleArg = ({ refName, modelType, oneOf }: MountedCall["args"][number]): unknown => {
    if (oneOf?.length) return oneOf[0];
    if (refName in plain) return plain[refName]();
    const modelRef = ConstantRegistry.getModelRef(refName, modelType);
    if (modelType) return bodyOf(modelRef as ConstantCls, known.userId);
    return structuredClone((modelRef as typeof PrimitiveScalar)[EXAMPLE_VALUE]);
  };
  return args.map((arg) => {
    const value =
      known[`${key}.${arg.name}`] ??
      known[arg.modelType ? `${arg.refName}Input` : arg.name] ??
      (arg.refName === "ID" ? known.userId : sampleArg(arg));
    return arg.arrDepth && !Array.isArray(value) ? [value] : value;
  });
};

// Turned away for who asks. A malformed argument or a missing record is left out: it would hide a call open to anyone.
const refusals = /^(Access denied by guard: |shared\.error\.(noAuthentication|notPlatformAdmin))/;

export const isTurnedAway = ({ refusal = "" }: Heard, ofApp?: RegExp) =>
  refusals.test(refusal) || !!ofApp?.test(refusal);

export const askAs = async (fetch: object, call: MountedCall, args: unknown[]): Promise<Heard> => {
  const handle = (fetch as { [handle: string]: Call })[call.handle];
  const heardBefore = roomFailures.length;
  try {
    if (call.kind !== "room") return { answer: await handle(...args) };
    const leave = handle(...args, () => undefined);
    const refusal = await until(() => roomFailures[heardBefore], 500).catch(() => null);
    if (typeof leave === "function") leave();
    return refusal ? { refusal } : { answer: "entered" };
  } catch (error) {
    return { refusal: error instanceof Error ? error.message : String(error) };
  }
};
