import { describe, expect, test } from "bun:test";
import type { ProcessWorkerOptions } from "akanjs/service";
import { type Internal, internal } from "../../signal/internal";
import { crossItemServiceModel } from "../multiInstance.fixture";
import { ScheduleResolver } from "./scheduleResolver";

const declared = (concurrency?: number) =>
  class extends internal(crossItemServiceModel, (builder) => ({
    sendMail: builder.process(Boolean, { concurrency }).exec(() => true),
  })) {};

const askedOf = (internalCls: ReturnType<typeof declared>) => {
  const asked: ProcessWorkerOptions[] = [];
  const queue = {
    registerProcessWorker: (_key: string, _run: unknown, options: ProcessWorkerOptions) => asked.push(options),
  };
  ScheduleResolver.resolve(internalCls, Object.assign(new internalCls(), { queue }) as unknown as Internal, "all");
  return asked.map(({ concurrency }) => concurrency);
};

describe("the concurrency of a process", () => {
  test("reaches the queue as it is declared", () => {
    expect(askedOf(declared(5))).toEqual([5]);
    expect(askedOf(declared())).toEqual([undefined]);
  });

  test("is refused where it is declared unless it is a whole number from 1", () => {
    for (const concurrency of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])
      expect(() => declared(concurrency)).toThrow(`concurrency is ${concurrency}: it says how many jobs`);
  });
});
