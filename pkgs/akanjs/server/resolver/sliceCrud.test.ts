import { describe, expect, test } from "bun:test";
import { ENDPOINT_META } from "akanjs/base";
import { crudEndpointsOf, modelNames, sliceNames, slicePageArgs } from "akanjs/common";
import type { EndpointInfo } from "../../signal/endpointInfo";
import { Public } from "../../signal/guards";
import { type SliceCls, slice } from "../../signal/slice";
import { serverResolverTestServiceModel } from "./resolver.contract.fixture";
import { SignalResolver } from "./signal.resolver";

const crudShelves = (sliceCls: SliceCls) => {
  const meta = SignalResolver.resolveSlice(sliceCls)[ENDPOINT_META] as { [key: string]: EndpointInfo };
  const names = modelNames("serverResolverTestItem");
  return [names.model, names.lightModel, names.createModel, names.updateModel, names.removeModel].map(
    (key) => meta[key]?.signalOption.mcp,
  );
};

describe("SliceCrud", () => {
  test("puts each verb's mcp shelf on its generated endpoint, where a server-side reader finds it", () => {
    class ShelvedSlice extends slice(
      serverResolverTestServiceModel,
      { guards: { root: Public, get: Public, cru: Public }, mcp: { get: false, cru: "agent", remove: true } },
      () => ({}),
    ) {}
    class ListedSlice extends slice(
      serverResolverTestServiceModel,
      { guards: { root: Public, get: Public, cru: Public } },
      () => ({}),
    ) {}
    expect(crudShelves(ShelvedSlice)).toEqual([false, false, "agent", "agent", undefined]);
    expect(crudShelves(ListedSlice)).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });

  test("mounts the endpoints the shared declaration names, with its type and arguments", () => {
    class ListedSlice extends slice(
      serverResolverTestServiceModel,
      { guards: { root: Public, get: Public, cru: Public } },
      () => ({}),
    ) {}
    const meta = SignalResolver.resolveSlice(ListedSlice)[ENDPOINT_META] as { [key: string]: EndpointInfo };
    const argsOf = (key: string) => meta[key]?.args.map((arg) => `${arg.type}:${arg.name}`);
    for (const { key, type, args } of crudEndpointsOf("serverResolverTestItem")) {
      expect(meta[key]?.type).toBe(type);
      expect(argsOf(key)).toEqual(args.map((arg) => `${arg.type}:${arg.name}`));
    }
    const { list } = sliceNames("serverResolverTestItem", "").endpoint;
    expect(argsOf(list)?.slice(-slicePageArgs.length)).toEqual(slicePageArgs.map(({ name }) => `search:${name}`));
  });
});
