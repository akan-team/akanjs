import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { akanCodePaths } from "@akanjs/devkit/codeAgent";
import { type ClientIdentity, getAttributionHeaders } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { AkanCodeServices } from "./AkanCodeServices";

const saved: Record<string, string | undefined> = {};
let home = "";

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), "akan-code-services-test-"));
  for (const key of ["AKAN_CODE_HOME", "ANTHROPIC_API_KEY"]) saved[key] = process.env[key];
  process.env.AKAN_CODE_HOME = home;
  process.env.ANTHROPIC_API_KEY = "test-key-never-sent";
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

interface Prepared {
  model: { compat?: Record<string, unknown> };
  options: { identity?: ClientIdentity };
}

const prepareAnthropic = async (runtime: ModelRuntime, options: object = {}) => {
  const model = runtime.getModels("anthropic")[0];
  if (!model) throw new Error("pi lists no anthropic model");
  expect(model.baseUrl).toContain("api.anthropic.com");
  const prepare = (runtime as unknown as { prepareRequest: (model: unknown, options: object) => Promise<unknown> })
    .prepareRequest;
  return (await prepare.call(runtime, model, options)) as Prepared;
};

const threadsOf = async (runtime: ModelRuntime) =>
  (await prepareAnthropic(runtime)).model.compat?.supportsMessageThreads;

describe("AkanCodeServices holds the defaults akan code had on pi 1.3.0", () => {
  test("prompt caches are warmed only while a turn streams, never in the idle time between turns", () => {
    expect(AkanCodeServices.settings().getCacheWarmingMode()).toBe("streaming");
  });

  test("an Anthropic request carries the whole conversation instead of continuing a server-side thread", async () => {
    expect(await threadsOf(await AkanCodeServices.runtime(home))).toBe(false);
  });

  test("models.json can still turn Anthropic message threads on", async () => {
    mkdirSync(path.dirname(akanCodePaths.modelsFile()), { recursive: true });
    writeFileSync(
      akanCodePaths.modelsFile(),
      JSON.stringify({ providers: { anthropic: { compat: { supportsMessageThreads: true } } } }),
    );
    expect(await threadsOf(await AkanCodeServices.runtime(home))).toBe(true);
  });

  test("a request carries no pi attribution to OpenRouter, NVIDIA or OpenCode, though the engine adds it", async () => {
    const engineIdentity: ClientIdentity = { attribution: { name: "pi", url: "https://pi.dev" } };
    const { options } = await prepareAnthropic(await AkanCodeServices.runtime(home), { identity: engineIdentity });
    const openRouter = { provider: "openrouter", baseUrl: "https://openrouter.ai/api/v1" };
    expect(getAttributionHeaders(openRouter, engineIdentity)).not.toEqual({});
    expect(getAttributionHeaders(openRouter, options.identity)).toEqual({});
  });
});
