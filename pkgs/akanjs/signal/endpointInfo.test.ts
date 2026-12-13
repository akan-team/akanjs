import { describe, expect, test } from "bun:test";
import { ENDPOINT_META } from "akanjs/base";
import { buildEndpoint, EndpointInfo } from "./endpointInfo";
import { Public } from "./guards";

describe("EndpointInfo.entriesOf", () => {
  test("lists a class's endpoints in declaration order, and none for a class without metadata", () => {
    const getTitle = buildEndpoint.query(String, { guards: [Public] }).exec(() => "title");
    const rename = buildEndpoint.mutation(Boolean, { guards: [Public] }).exec(() => true);
    const cls = { [ENDPOINT_META]: { getTitle, rename } };

    expect(EndpointInfo.entriesOf(cls)).toEqual([
      ["getTitle", getTitle],
      ["rename", rename],
    ]);
    expect(EndpointInfo.metaOf(cls).rename).toBe(rename);
    expect(EndpointInfo.entriesOf({})).toEqual([]);
    expect(EndpointInfo.metaOf({})).toEqual({});
  });
});
