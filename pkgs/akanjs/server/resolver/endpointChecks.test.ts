import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { getDefaultInjectRegistry, getDefaultLiveRegistry } from "akanjs/service";
import { endpoint, type EndpointCls } from "../../signal/endpoint";
import { Public } from "../../signal/guards";
import { Machine } from "../../signal/internalArg";
import { Ed25519Key } from "../ed25519Key";
import { makeEnv, serverResolverTestServiceModel } from "./resolver.contract.fixture";
import { SignalResolver } from "./signal.resolver";

const keys = ["AKAN_MACHINE_PUBLIC_KEY", "AKAN_MACHINE_PRIVATE_KEY", "NODE_ENV", "AKAN_PUBLIC_ENV"] as const;
const saved = keys.map((key) => [key, process.env[key]] as const);

const boot = (Endpoint: EndpointCls) => {
  const lines: string[] = [];
  const spies = (["warn", "error"] as const).map((level) =>
    spyOn(SignalResolver.logger, level).mockImplementation((line: string) => void lines.push(`${level}: ${line}`)),
  );
  try {
    SignalResolver.resolveEndpoint(Endpoint, new Endpoint(), {
      registry: getDefaultInjectRegistry(),
      env: makeEnv() as never,
      live: getDefaultLiveRegistry(),
      middleware: new Map(),
    });
    return { lines };
  } catch (error) {
    return { lines, error };
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
};

afterEach(() => {
  for (const [key, value] of saved)
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
});

describe("what a server says of its endpoints as it starts", () => {
  test("names every endpoint for a machine when it has no key to verify one, and none when it has", () => {
    delete process.env.AKAN_MACHINE_PUBLIC_KEY;
    delete process.env.AKAN_MACHINE_PRIVATE_KEY;
    class OneEndpoint extends endpoint(serverResolverTestServiceModel, ({ query }) => ({
      beat: query(String, { guards: [Public] })
        .with(Machine)
        .exec(() => "beat"),
      open: query(String, { guards: [Public] }).exec(() => "open"),
    })) {}
    class TwoEndpoint extends endpoint(serverResolverTestServiceModel, ({ query }) => ({
      beat: query(String, { guards: [Public] })
        .with(Machine)
        .exec(() => "beat"),
      pulse: query(String, { guards: [Public] })
        .with(Machine)
        .exec(() => "pulse"),
    })) {}
    const why =
      "and this server has neither AKAN_MACHINE_PUBLIC_KEY nor AKAN_MACHINE_PRIVATE_KEY to verify a machine token";
    expect(boot(OneEndpoint)).toEqual({
      lines: [`error: beat takes .with(Machine), ${why}: every machine call to it is refused.`],
    });
    expect(boot(TwoEndpoint)).toEqual({
      lines: [`error: beat, pulse take .with(Machine), ${why}: every machine call to them is refused.`],
    });
    process.env.AKAN_MACHINE_PRIVATE_KEY = Ed25519Key.generate().privatePem;
    expect(boot(TwoEndpoint)).toEqual({ lines: [] });
  });

  test("warns about a method on an endpoint that is not a mutation", () => {
    class VerbEndpoint extends endpoint(serverResolverTestServiceModel, ({ query, mutation }) => ({
      read: query(String, { guards: [Public], method: "PUT" } as never).exec(() => "read"),
      write: mutation(String, { guards: [Public], method: "PUT" }).exec(() => "write"),
    })) {}
    expect(boot(VerbEndpoint)).toEqual({ lines: ['warn: "read" declares method PUT on a query, which is ignored.'] });
  });

  test("stops at an endpoint without guards before it looks at anything else", () => {
    process.env.NODE_ENV = "production";
    process.env.AKAN_PUBLIC_ENV = "main";
    delete process.env.AKAN_MACHINE_PUBLIC_KEY;
    delete process.env.AKAN_MACHINE_PRIVATE_KEY;
    // @ts-expect-error -- "unhandled has no .exec()"
    class OpenEndpoint extends endpoint(serverResolverTestServiceModel, ({ query }) => ({
      open: query(String)
        .with(Machine)
        .exec(() => "open"),
      wide: query(String).exec(() => "wide"),
      unhandled: query(String, { guards: [Public] }),
    })) {}
    const { lines, error } = boot(OpenEndpoint as never);
    expect(error).toMatchObject({
      code: "unguardedEndpoint",
      message: expect.stringContaining("open, wide declare no guards, so every call to them would be refused."),
    });
    expect(lines).toEqual([]);
    process.env.NODE_ENV = "test";
    expect(boot(OpenEndpoint as never)).toMatchObject({
      lines: [
        expect.stringMatching(/^warn: open, wide declare no guards, so every call to them is refused\./),
        expect.stringMatching(/^error: open takes \.with\(Machine\)/),
      ],
      error: { code: "missingHandler" },
    });
  });
});
