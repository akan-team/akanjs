import { expect, test } from "bun:test";

test("a server page's late piece holds with code the page has, in no boundary that shows it only later", async () => {
  const proc = Bun.spawn(
    [process.execPath, "--conditions", "react-server", `${import.meta.dir}/lazy.server.fixture.tsx`],
    { cwd: import.meta.dir, env: { ...process.env, NODE_ENV: "production" }, stdout: "pipe", stderr: "pipe" },
  );
  const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  expect({ exit: await proc.exited, stderr }).toEqual({ exit: 0, stderr: "" });
  expect(JSON.parse(stdout)).toEqual({
    references: ["pkgs/akanjs/server/browser/rscSegmentOutlet.tsx#AkanLateCodeHold"],
    boundaries: 1,
  });
});
