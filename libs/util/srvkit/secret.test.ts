import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as base from "akanjs/base";
import { Logger, type LoggerSinkEntry } from "akanjs/common";
import { type ModulesOptions, option } from "../lib/option";
import { jwtSign } from "./jwt";
import {
  assertJwtSecretConfigured,
  generateHost,
  generateHosts,
  generateJwtSecret,
  resolveJwt,
  resolveJwtSecret,
} from "./secret";

describe("assertJwtSecretConfigured", () => {
  const originalJwtSecret = process.env.JWT_SECRET;

  afterEach(() => {
    if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalJwtSecret;
  });

  test("refuses a derived secret anywhere but a developer's machine, whatever the environment says", () => {
    delete process.env.JWT_SECRET;
    process.env.AKAN_ALLOW_DERIVED_JWT_SECRET = "1";
    try {
      expect(() => assertJwtSecretConfigured({ operationMode: "cloud" })).toThrow("util.error.jwtSecretRequired");
    } finally {
      delete process.env.AKAN_ALLOW_DERIVED_JWT_SECRET;
    }
    expect(() => assertJwtSecretConfigured({ operationMode: "local" })).not.toThrow();
  });

  test("accepts a secret from either channel", () => {
    process.env.JWT_SECRET = "from-env";
    expect(() => assertJwtSecretConfigured({ operationMode: "cloud" })).not.toThrow();
    delete process.env.JWT_SECRET;
    expect(() => assertJwtSecretConfigured({ operationMode: "cloud", configuredSecret: "from-config" })).not.toThrow();
  });
});

describe("an env file that sets nothing", () => {
  //? What `akan sync` seeds into each env file a fresh clone lacks; `akan typecheck util` holds it to the type.
  const seeded: ModulesOptions = {};
  const local = {
    operationMode: "local",
    appName: "koyo",
    environment: "local",
    repoName: "akanjs",
    serveDomain: "localhost",
  } as ReturnType<typeof base.getEnv>;
  const originalEnv = {
    JWT_SECRET: process.env.JWT_SECRET,
    HOST_NAME: process.env.HOST_NAME,
  };

  beforeEach(() => {
    for (const key of Object.keys(originalEnv)) delete process.env[key];
  });

  afterEach(() => {
    mock.restore();
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  test("boots locally on the derived secret and localhost", () => {
    spyOn(base, "getEnv").mockReturnValue(local);
    expect(Object.fromEntries(option.getUses(seeded))).toEqual({
      jwtSecret: generateJwtSecret("koyo", "local", "akanjs"),
      host: "localhost",
      hosts: ["localhost"],
    });
  });

  test("is refused at boot outside local", () => {
    spyOn(base, "getEnv").mockReturnValue({ ...local, operationMode: "cloud", environment: "main" });
    expect(() => option.getUses(seeded)).toThrow("util.error.jwtSecretRequired");
  });
});

describe("resolveJwtSecret", () => {
  const originalJwtSecret = process.env.JWT_SECRET;

  afterEach(() => {
    if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalJwtSecret;
  });

  test("prefers JWT_SECRET env over configured and generated secrets", () => {
    process.env.JWT_SECRET = "from-env";
    expect(resolveJwtSecret("portal", "local", "from-config", "repo")).toBe("from-env");
  });

  test("uses configured secret when JWT_SECRET is unset", () => {
    delete process.env.JWT_SECRET;
    expect(resolveJwtSecret("portal", "local", "from-config", "repo")).toBe("from-config");
  });

  test("falls back to generateJwtSecret with the same seed", () => {
    delete process.env.JWT_SECRET;
    expect(resolveJwtSecret("portal", "local", undefined, "repo")).toBe(generateJwtSecret("portal", "local", "repo"));
  });
});

describe("resolveJwt", () => {
  const secret = "resolve-jwt-test-secret";
  const publicEnv = {
    AKAN_PUBLIC_APP_NAME: "resolvejwt",
    AKAN_PUBLIC_REPO_NAME: "akanjs",
    AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
    AKAN_PUBLIC_ENV: "local",
    AKAN_PUBLIC_OPERATION_MODE: "local",
  };
  const originalEnv = Object.fromEntries(Object.keys(publicEnv).map((key) => [key, process.env[key]]));
  const anonymous = { appName: "resolvejwt", environment: "local" as const };
  let token = "";

  beforeAll(async () => {
    Object.assign(process.env, publicEnv);
    token = await jwtSign({ appName: "resolvejwt", environment: "local", tokenType: "access" }, secret);
  });

  afterAll(() => {
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  test("reads a bearer credential whatever the scheme's case or the spaces before it, as /mcp does", async () => {
    for (const authorization of [`Bearer ${token}`, `bearer ${token}`, `BEARER ${token}`, `Bearer  ${token}`])
      expect(await resolveJwt(secret, authorization, anonymous)).toMatchObject({ tokenType: "access" });
  });

  test("never writes the credential into the log when it fails to verify", async () => {
    const entries: LoggerSinkEntry[] = [];
    const removeSink = Logger.addSink((entry) => void entries.push(entry));
    Logger.setLevel("verbose");
    try {
      const forged = `${token.slice(0, -4)}AAAA`;
      expect(await resolveJwt(secret, `Bearer ${forged}`, anonymous)).toBe(anonymous);
      expect(entries.length).toBeGreaterThan(0);
      for (const entry of entries) expect(entry.message).not.toContain(forged);
    } finally {
      removeSink();
      Logger.setLevel("info");
    }
  });

  test("reads the second credential only after this app's own token past its expiry", async () => {
    const claims = { appName: "resolvejwt", environment: "local", tokenType: "access" };
    const past = { expiresAt: base.dayjs().subtract(1, "minute") };
    const second = `Bearer ${await jwtSign({ ...claims, sid: "second" }, secret)}`;
    const read = async (first: string, then: string | undefined = second) =>
      await resolveJwt<typeof anonymous>(secret, `Bearer ${first}`, anonymous, then);

    expect(await read(await jwtSign({ ...claims, sid: "first" }, secret, past))).toMatchObject({ sid: "second" });
    expect(await read(await jwtSign({ ...claims, sid: "first" }, secret))).toMatchObject({ sid: "first" });
    for (const refused of [
      "not-a-token",
      await jwtSign({ ...claims, sid: "first" }, "another-secret", past),
      await jwtSign({ ...claims, appName: "elsewhere" }, secret, past),
      await jwtSign({ ...claims, appName: "elsewhere" }, secret),
      await jwtSign({ ...claims, environment: "main" }, secret, past),
    ])
      expect(await read(refused)).toBe(anonymous);
    expect(await read(await jwtSign(claims, secret, past), "Bearer not-a-token")).toBe(anonymous);
    expect(await resolveJwt(secret, `Bearer ${await jwtSign(claims, secret, past)}`, anonymous)).toBe(anonymous);
  });

  test("reads no second credential of someone else than the one the first was signed for", async () => {
    const claims = { appName: "resolvejwt", environment: "local", tokenType: "access" };
    const past = { expiresAt: base.dayjs().subtract(1, "minute") };
    const read = async (first: object, then: object) =>
      await resolveJwt<typeof anonymous & { self?: object }>(
        secret,
        `Bearer ${await jwtSign({ ...claims, ...first }, secret, past)}`,
        anonymous,
        `Bearer ${await jwtSign({ ...claims, ...then }, secret)}`,
      );
    const [ann, ben, root] = [{ id: "ann" }, { id: "ben" }, { id: "root" }];

    expect(await read({ self: ann }, { self: ben })).toBe(anonymous);
    expect(await read({ self: ann, me: root }, { self: ben, me: root })).toBe(anonymous);
    expect(await read({ me: root }, { me: ben })).toBe(anonymous);
    expect(await read({ self: ann }, { self: ann, me: root })).toMatchObject({ self: ann, me: root });
    expect(await read({ self: ann, me: root }, { self: ann })).toMatchObject({ self: ann });
  });

  test("stays anonymous for every header /mcp's bearer check reads no token from", async () => {
    for (const authorization of [
      undefined,
      token,
      `Basic ${token}`,
      `Bearer\t${token}`,
      ` Bearer ${token}`,
      "Bearer ",
      `Bearer ${token} trailing`,
      `Bearer ${token}\tx`,
    ])
      expect(await resolveJwt(secret, authorization, anonymous)).toBe(anonymous);
  });
});

describe("generateHosts", () => {
  const originalHostName = process.env.HOST_NAME;
  const cloud = {
    operationMode: "cloud",
    appName: "koyo",
    environment: "main",
    serveDomain: "example.com",
  } as ReturnType<typeof base.getEnv>;

  afterEach(() => {
    mock.restore();
    if (originalHostName === undefined) delete process.env.HOST_NAME;
    else process.env.HOST_NAME = originalHostName;
  });

  test("keeps a string as one host and an array in order, with the first name canonical", () => {
    expect(generateHost({ hostname: "koyo.example" })).toBe("koyo.example");
    expect(generateHosts({ hostname: "koyo.example" })).toEqual(["koyo.example"]);
    expect(generateHosts({ hostname: [" koyo.example ", "", "www.koyo.example"] })).toEqual([
      "koyo.example",
      "www.koyo.example",
    ]);
    expect(generateHost({ hostname: ["koyo.example", "www.koyo.example"] })).toBe("koyo.example");
  });

  test("HOST_NAME replaces the declared list", () => {
    process.env.HOST_NAME = "from-env.example";
    expect(generateHosts({ hostname: ["koyo.example", "www.koyo.example"] })).toEqual(["from-env.example"]);
    expect(generateHost({ hostname: ["koyo.example", "www.koyo.example"] })).toBe("from-env.example");
  });

  test("an empty declaration falls back to the derived host", () => {
    const getEnv = spyOn(base, "getEnv").mockReturnValue(cloud);
    expect(generateHosts({})).toEqual(["koyo-main.example.com"]);
    getEnv.mockReturnValue({ ...cloud, operationMode: "local" });
    expect(generateHosts({ hostname: null })).toEqual(["localhost"]);
    expect(generateHosts({ hostname: [] })).toEqual(["localhost"]);
  });
});
