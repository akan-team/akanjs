import { expect, test } from "bun:test";

test("a server component hands RecentTime a function of its own and Time a zone, which the browser is sent as text", async () => {
  const proc = Bun.spawn(
    [process.execPath, "--conditions", "react-server", `${import.meta.dir}/recentTimeOnServer.fixture.tsx`],
    { cwd: import.meta.dir, env: { ...process.env, NODE_ENV: "production" }, stdout: "pipe", stderr: "pipe" },
  );
  const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  expect({ exit: await proc.exited, stderr }).toEqual({ exit: 0, stderr: "" });
  expect(JSON.parse(stdout)).toEqual({
    wordings: ["-3 minute 3분 전"],
    drawn: 2,
    times: [
      [Date.parse("2026-12-24T15:42:00Z"), "YYYY-MM-DD HH:mm"],
      [Date.parse("2026-12-24T15:42:00Z"), "HH:mm"],
    ],
    zoned: ["12월 25일 금요일 00:42"],
    errors: [],
  });
}, 60_000);
