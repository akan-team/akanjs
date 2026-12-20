import { describe, expect, test } from "bun:test";
import { WithheldEnvFile } from "./withheldEnvFile";

describe("WithheldEnvFile", () => {
  test("names every env.server and env.client file under an env folder, whatever its case or separator", () => {
    for (const fileName of [
      "/ws/apps/shop/env/env.server.ts",
      "/ws/apps/shop/env/env.server.debug.ts",
      "/ws/libs/shared/env/env.client.main.kr-1.ts",
      "env/env.client.ts",
      "C:\\ws\\apps\\shop\\env\\env.server.debug.ts",
      "/ws/apps/shop/ENV/Env.Server.ts",
    ])
      expect(WithheldEnvFile.isEnvFile(fileName)).toBe(true);
    for (const fileName of [
      "/ws/apps/shop/env/index.ts",
      "/ws/apps/shop/env/env.server.ts.bak",
      "/ws/apps/shop/lib/env.server.ts",
      "/ws/apps/shop/myenv/env.server.ts",
      "/ws/apps/shop/env/env.shared.ts",
    ])
      expect(WithheldEnvFile.isEnvFile(fileName)).toBe(false);
  });

  test("finds an env file named inside tool output", () => {
    expect(WithheldEnvFile.namesEnvFile("    at apps/shop/env/env.server.debug.ts:3:9")).toBe(true);
    expect(WithheldEnvFile.namesEnvFile("    at apps/shop/lib/memo/memo.service.ts:3:9")).toBe(false);
  });
});
