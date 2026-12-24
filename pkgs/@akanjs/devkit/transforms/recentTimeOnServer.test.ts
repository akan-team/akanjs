import { expect, test } from "bun:test";

test("a server component hands RecentTime a Dayjs and a function of its own, which the browser is sent as text", async () => {
  const proc = Bun.spawn(
    [process.execPath, "--conditions", "react-server", `${import.meta.dir}/recentTimeOnServer.fixture.tsx`],
    { cwd: import.meta.dir, env: { ...process.env, NODE_ENV: "production" }, stdout: "pipe", stderr: "pipe" },
  );
  const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  expect({ exit: await proc.exited, stderr }).toEqual({ exit: 0, stderr: "" });
  expect(JSON.parse(stdout)).toEqual({ wordings: ["-3 minute 3분 전"], drawn: 2, errors: [] });
}, 60_000);
