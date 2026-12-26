import { expect, test } from "bun:test";
import { EndpointInfo } from "akanjs/signal";
import { EndpointAddress } from "./endpointAddress";

type Options = NonNullable<ConstructorParameters<typeof EndpointInfo>[2]>;

test.each<[Options, string]>([
  [{}, "/invoice/hold/:id"],
  [{ name: "pause" }, "/invoice/pause/:id"],
  [{ path: "/v2/hold/:id" }, "/invoice/v2/hold/:id"],
  [{ path: "hold", name: "pause", prefix: "/bill/" }, "/bill/hold"],
  [{ prefix: false }, "/hold/:id"],
  [{ prefix: "" }, "/hold/:id"],
])("an endpoint with %j is read at the address the server mounts it at", (options, address) => {
  const info = new EndpointInfo("mutation", String, options).param("id", String);
  const { name, path, prefix } = options;
  const written = Object.entries({ name, path, prefix }).filter(([, value]) => value !== undefined);
  const call = {
    args: [{ kind: "param" as const, name: "id", type: "String", optional: false }],
    returns: "String",
    route: { options: Object.fromEntries(written) as Record<string, string | false>, partial: false },
    deprecated: false,
  };
  expect(info.getRoutePath("hold", "invoice")).toBe(address);
  expect(new EndpointAddress("hold", "mutation", call, "invoice").text).toBe(`POST ${address}`);
});
