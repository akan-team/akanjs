import { describe, expect, test } from "bun:test";
import { mkdir, stat } from "node:fs/promises";
import path from "node:path";
import dayjs from "dayjs";
import { printedInOwnProcess, tempDirs } from "../test/testHelpers";
import { GlobalConfig } from "./globalConfig";

const tempHome = tempDirs("akan-global-config-");
//* A child process, so `~/.akan` resolves under the temp HOME and never the person's own.
const writeConfigUnder = async (home: string) => {
  const proc = Bun.spawn(
    [
      "bun",
      "-e",
      `await (await import(${JSON.stringify(path.join(import.meta.dir, "globalConfig.ts"))})).GlobalConfig.setTestTargets({});`,
    ],
    { env: { ...process.env, HOME: home, USERPROFILE: home }, stdout: "pipe", stderr: "pipe" },
  );
  expect(await proc.exited).toBe(0);
};
const modeOf = async (target: string) => (await stat(target)).mode & 0o777;

const workspace = (cloudHost: string | null) => ({ getConfig: async () => ({ cloudHost }) });

describe("GlobalConfig", () => {
  test("needRefreshToken asks for a refresh in a token's last hour, or in the second half of a shorter life", () => {
    const token = (issuedAgoMin: number | null, expiresInMin: number) => ({
      jwt: "jwt",
      refreshToken: "refresh",
      expiresAt: dayjs().add(expiresInMin, "minute"),
      issuedAt: issuedAgoMin === null ? null : dayjs().subtract(issuedAgoMin, "minute"),
    });
    const week = 7 * 24 * 60;
    expect(GlobalConfig.needRefreshToken(token(0, 60))).toBe(false);
    expect(GlobalConfig.needRefreshToken(token(25, 35))).toBe(false);
    expect(GlobalConfig.needRefreshToken(token(35, 25))).toBe(true);
    expect(GlobalConfig.needRefreshToken(token(0, 10))).toBe(false);
    expect(GlobalConfig.needRefreshToken(token(week - 61, 61))).toBe(false);
    expect(GlobalConfig.needRefreshToken(token(week - 59, 59))).toBe(true);
    expect(GlobalConfig.needRefreshToken(token(null, 61))).toBe(false);
    expect(GlobalConfig.needRefreshToken(token(null, 59))).toBe(true);
    expect(GlobalConfig.isExpired(token(59, 1))).toBe(false);
    expect(GlobalConfig.isExpired(token(61, -1))).toBe(true);
    expect(GlobalConfig.needRefreshToken({ ...token(0, 59), issuedAt: dayjs("not a date") })).toBe(true);
  });

  test("keeps a token's issuedAt through config.json, and leaves the key out when there is none", () => {
    const issuedAt = dayjs().subtract(10, "minute");
    const token = { jwt: "jwt", refreshToken: "refresh", expiresAt: dayjs().add(50, "minute"), issuedAt };
    const read = GlobalConfig.toAccessToken(
      JSON.parse(JSON.stringify(GlobalConfig.toAccessTokenDto(token))) as ReturnType<
        typeof GlobalConfig.toAccessTokenDto
      >,
    );
    expect(Math.abs(read.issuedAt?.diff(issuedAt) ?? Number.NaN)).toBeLessThan(1_000);
    expect(GlobalConfig.needRefreshToken(read)).toBe(false);
    const legacy = { jwt: "jwt", refreshToken: "refresh", expiresAt: null };
    expect(GlobalConfig.toAccessTokenDto(GlobalConfig.toAccessToken(legacy))).toEqual(legacy);
  });

  test("hostFor spells --host the way the workspace's cloud.host is spelled, so one login serves both", async () => {
    for (const given of ["https://cloud.example.com/", "https://Cloud.Example.com:443", "https://cloud.example.com//"])
      expect(await GlobalConfig.hostFor(workspace(null), given)).toBe("https://cloud.example.com");
    expect(await GlobalConfig.hostFor(workspace("https://cloud.example.com"), "https://cloud.example.com/")).toBe(
      await GlobalConfig.hostFor(workspace("https://cloud.example.com"), null),
    );
    expect(await GlobalConfig.hostFor(workspace(null), "https://example.com/cloud/")).toBe("https://example.com/cloud");
    expect(await GlobalConfig.hostFor(workspace(null), "http://localhost:8283/")).toBe("http://localhost:8283");
    expect(await GlobalConfig.hostFor(workspace(null))).toBe(GlobalConfig.akanCloudHost);
  });

  test.skipIf(process.platform === "win32")(
    "keeps ~/.akan to its owner: a new one is made 0700 and a looser one it owns is tightened",
    async () => {
      const fresh = await tempHome();
      await writeConfigUnder(fresh);
      expect(await modeOf(path.join(fresh, ".akan"))).toBe(0o700);
      expect(await modeOf(path.join(fresh, ".akan", "config.json"))).toBe(0o600);

      const loose = await tempHome();
      await mkdir(path.join(loose, ".akan"), { mode: 0o755 });
      await writeConfigUnder(loose);
      expect(await modeOf(path.join(loose, ".akan"))).toBe(0o700);
    },
    20_000,
  );
});

describe("GlobalConfig.refreshHostAuth", () => {
  const [host, other] = ["https://cloud.example.com", "https://other.example.com"];
  /** What `body` returns in a process whose home is a new folder, signed in to both hosts, one token due for a refresh. */
  const signedIn = async (body: string) => {
    const home = await tempHome();
    const script = `Object.assign(process.env, { HOME: ${JSON.stringify(home)}, USERPROFILE: ${JSON.stringify(home)} });
const { GlobalConfig } = await import(${JSON.stringify(path.join(import.meta.dir, "globalConfig.ts"))});
const { default: dayjs } = await import("dayjs");
const [host, other] = ${JSON.stringify([host, other])};
const token = (name, minutes) => ({ jwt: name, refreshToken: name + "-refresh", expiresAt: dayjs().add(minutes, "minute") });
await GlobalConfig.setHostConfig({ host, auth: { accessToken: token("old", 5), self: { id: "me" } } });
await GlobalConfig.setHostConfig({ host: other, auth: { accessToken: token("elsewhere", 5) } });
const stored = async (name = host) => {
  const { auth } = await GlobalConfig.getHostConfig(name);
  return [auth?.accessToken?.jwt, auth?.accessToken?.refreshToken];
};
const sent = [];
console.log(JSON.stringify(await (async () => { ${body} })()));`;
    return await printedInOwnProcess(script, import.meta.dir);
  };

  test("takes the refresh token off the disk before it is sent, and stores what comes back for that host alone", async () => {
    const answer = await signedIn(`
      const { auth } = await GlobalConfig.refreshHostAuth(host, async (refreshToken) => {
        sent.push(refreshToken, await stored());
        return token("new", 60 * 24);
      });
      return { sent, returned: [auth.accessToken.jwt, auth.self], stored: await stored(), other: await stored(other) };`);
    expect(answer).toEqual({
      sent: ["old-refresh", ["old", null]],
      returned: ["new", { id: "me" }],
      stored: ["new", "new-refresh"],
      other: ["elsewhere", "elsewhere-refresh"],
    });
  }, 20_000);

  test("never sends a refresh token a second time, whether the first try failed or another command is at it", async () => {
    const answer = await signedIn(`
      const refuse = async (refreshToken) => { sent.push(refreshToken); throw new Error("offline"); };
      const first = await GlobalConfig.refreshHostAuth(host, refuse);
      await GlobalConfig.refreshHostAuth(host, refuse);
      const renew = async (refreshToken) => { sent.push(refreshToken); await Bun.sleep(20); return token("new", 60 * 24); };
      const both = await Promise.all([1, 2].map(() => GlobalConfig.refreshHostAuth(other, renew)));
      return { sent, kept: first.auth.accessToken.jwt, stored: await stored(), both: both.map(({ auth }) => auth.accessToken.jwt) };`);
    expect(answer).toEqual({
      sent: ["old-refresh", "elsewhere-refresh"],
      kept: "old",
      stored: ["old", null],
      both: ["new", "new"],
    });
  }, 20_000);
});
