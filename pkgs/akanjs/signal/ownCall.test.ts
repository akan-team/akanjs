import { describe, expect, test } from "bun:test";
import { TraceContext } from "../common/TraceContext";
import { ClientReportId } from "../server/clientReportId";
import { OwnCall } from "./ownCall";

const traceId = "0af7651916cd43dd8448eb211c80319c";
const key = OwnCall.newKey();
const madeFor = (value: string, by = key) => OwnCall.madeFor(new Headers({ [TraceContext.ownCallHeader]: value }), by);

describe("OwnCall", () => {
  test("names the request a call was made for to a holder of the key it was marked with", () => {
    const mark = OwnCall.mark(traceId, key) ?? "";
    expect(madeFor(mark)).toBe(traceId);
    expect(madeFor(mark, OwnCall.newKey())).toBeNull();
    expect(OwnCall.madeFor(new Headers(), key)).toBeNull();
  });

  test("takes neither the id alone, nor another id's mark, nor what a visitor is handed to report by", () => {
    const [, mac = ""] = (OwnCall.mark(traceId, key) ?? "").split(".");
    const refused = [
      traceId,
      `${traceId}.`,
      `${traceId}.${"A".repeat(43)}`,
      `1${traceId.slice(1)}.${mac}`,
      `${traceId}.${mac}x`,
      ClientReportId.sign(traceId),
    ];
    expect(refused.map((value) => madeFor(value))).toEqual(refused.map(() => null));
  });

  test("marks nothing in a process that was handed no key", () => {
    expect(OwnCall.mark(traceId, undefined)).toBeUndefined();
    expect(OwnCall.mark(traceId, "")).toBeUndefined();
  });
});
