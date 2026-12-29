import { afterEach, expect, test } from "bun:test";
import { LookedStore } from "./valueLook.fixture";
import { leastTurns, WaitingRooms, type WorkerReport, type WorkerRole } from "./valueLookWorker.fixture";

let looked: LookedStore | undefined;
afterEach(async () => {
  await looked?.close();
});

const run = async (file: string, role: WorkerRole): Promise<WorkerReport> => {
  const worker = Bun.spawn([process.execPath, `${import.meta.dir}/valueLookWorker.fixture.ts`, file, role, "2500"], {
    env: { ...process.env, AKAN_DATABASE_MODE: "multiple" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err] = await Promise.all([new Response(worker.stdout).text(), new Response(worker.stderr).text()]);
  const report = out.trimEnd().split("\n").at(-1) ?? "";
  if (!report.startsWith("{")) throw new Error(`the ${role} worker ended with ${await worker.exited}: ${out}${err}`);
  return JSON.parse(report) as WorkerReport;
};

test("several processes read one file right while one writes and one takes its indexes away and builds them", async () => {
  looked = await LookedStore.open(WaitingRooms.schema(), WaitingRooms.rows());
  const { file } = looked;
  const roles: WorkerRole[] = ["reads", "reads", "writes", "indexes"];
  const reports = await Promise.all(roles.map(async (role) => await run(file, role)));
  expect(reports.flatMap(({ role, wrong }) => wrong.map((one) => `${role}: ${one}`))).toEqual([]);
  expect(reports.map(({ turns }) => turns >= leastTurns)).toEqual(roles.map(() => true));
  for (const { role, held } of reports) if (role === "reads") expect(held).toBeGreaterThan(0);
}, 30_000);
