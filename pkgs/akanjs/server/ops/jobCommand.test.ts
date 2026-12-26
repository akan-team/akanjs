import { describe, expect, spyOn, test } from "bun:test";
import type { FailedJob, QueueAdaptor } from "akanjs/service";
import type { AkanServer } from "../akanServer";
import { JobCommand } from "./jobCommand";
import { jobUsage } from "./jobUsage";
import { OpsCommand } from "./opsCommand";

const failedAt = new Date("2026-12-25T04:51:05.000Z");
const failed: FailedJob[] = [
  { id: "b", name: "sendMail", failedAt, attempts: 3, error: "Error: refused\n    at send", args: ["ann"] },
  { id: "a", name: "sendMail", failedAt, attempts: 1, error: "Error: silent", args: ["ben"] },
];
const left: FailedJob = { id: "c", name: "sendLetter", failedAt, attempts: 1, error: "Error: lost", args: [] };
const queue: QueueAdaptor = {
  registerProcessWorker: () => ({ close: () => undefined }),
  registerProcessQueue: async () => ({ id: "", name: "", data: [], attemptsMade: 0 }),
  stats: async (names) =>
    names.map((name) => ({ name, waiting: 12, delayed: 0, running: 1, failed: 2, oldestWaitingMs: 5 })),
  failedJobs: async (name, limit = 50) => [...failed, left].filter((job) => job.name === name).slice(0, limit),
  rerunFailed: async (_name, id) => failed.some((job) => job.id === id),
  dropFailed: async (_name, id) => [...failed, left].some((job) => job.id === id),
};

const appOf = (adaptor: QueueAdaptor) => {
  const calls: string[] = [];
  const open = async () => {
    calls.push("open the queue");
    return { queue: adaptor, names: ["sendMail", "bill"] };
  };
  const stop = async () => void calls.push("stop");
  const server = {
    start: async () => void calls.push("start"),
    runJobCommand: async (argv: string[]) => await JobCommand.run({ open, stop }, argv),
  } as unknown as AkanServer;
  return { calls, host: { importServer: async () => ({ server }) } };
};

describe("ops jobs", () => {
  const run = async (argv: string[], adaptor = queue) => {
    const said: string[] = [];
    const { calls, host } = appOf(adaptor);
    const written = [process.stdout, process.stderr].map((stream) =>
      spyOn(stream, "write").mockImplementation(((text: string, done?: () => void) => {
        said.push(text);
        done?.();
        return true;
      }) as typeof stream.write),
    );
    try {
      return { code: await OpsCommand.run(["jobs", ...argv], host), text: said.join(""), calls };
    } finally {
      for (const spy of written) spy.mockRestore();
    }
  };

  test("counts the jobs of every process, on a server that opens its queue alone", async () => {
    expect(await run(["list"])).toEqual({
      code: 0,
      text: [
        "sendMail  12 waiting  0 delayed  1 running  2 failed",
        "bill      12 waiting  0 delayed  1 running  2 failed\n",
      ].join("\n"),
      calls: ["open the queue", "stop"],
    });
  });

  test("lists what failed with the first line of its error, and its arguments only when asked", async () => {
    const lines = [
      "b  2026-12-25T04:51:05.000Z  3 runs  Error: refused",
      "a  2026-12-25T04:51:05.000Z  1 run   Error: silent",
    ];
    expect((await run(["list", "sendMail"])).text).toBe(`${lines.join("\n")}\n`);
    expect((await run(["list", "sendMail", "--limit", "1", "--args"])).text).toBe(`${lines[0]}  ["ann"]\n`);
    const { jobs } = JSON.parse((await run(["list", "sendMail", "--json"])).text) as { jobs: object[] };
    expect(jobs).toHaveLength(2);
    expect(jobs[0]).not.toHaveProperty("args");
  });

  test("answers for each id, and ends as failed when one is not there", async () => {
    expect(await run(["rerun", "sendMail", "a", "b"])).toMatchObject({
      code: 0,
      text: "a  queued again with all its attempts\nb  queued again with all its attempts\n",
    });
    expect(await run(["drop", "sendMail", "a", "gone"])).toMatchObject({
      code: 1,
      text: "a  dropped\ngone  no failed job of sendMail\n",
    });
  });

  test("answers for the ids beside one the queue failed at", async () => {
    const rerunFailed = async (_name: string, id: string) => {
      if (id === "b") throw new Error("Redis is away");
      return true;
    };
    expect(await run(["rerun", "sendMail", "a", "b", "c"], { ...queue, rerunFailed })).toMatchObject({
      code: 1,
      text: "a  queued again with all its attempts\nc  queued again with all its attempts\nb  Redis is away\n",
      calls: ["open the queue", "stop"],
    });
  });

  test("lists and drops what a process the app no longer has left behind, and runs none of it", async () => {
    expect(await run(["list", "sendLetter"])).toMatchObject({
      code: 0,
      text: "c  2026-12-25T04:51:05.000Z  1 run  Error: lost\n",
    });
    expect(await run(["drop", "sendLetter", "c"])).toMatchObject({ code: 0, text: "c  dropped\n" });
    expect(await run(["rerun", "sendLetter", "c"])).toMatchObject({
      code: 1,
      text: 'ops jobs: No process is named "sendLetter"; this app has sendMail, bill\n',
    });
  });

  test("names the app's processes for one it does not have, and stops the server", async () => {
    const { code, text, calls } = await run(["list", "sendMial"]);
    expect({ code, stopped: calls.at(-1) }).toEqual({ code: 1, stopped: "stop" });
    expect(text).toBe('ops jobs: No process is named "sendMial"; this app has sendMail, bill\n');
  });

  test("says why it cannot work with a queue of the app's own", async () => {
    const { registerProcessWorker, registerProcessQueue } = queue;
    const { code, text } = await run(["list"], { registerProcessWorker, registerProcessQueue });
    expect(code).toBe(1);
    expect(text).toContain("The queue adaptor of this app cannot list its jobs");
  });

  test("starts nothing for arguments it cannot read", async () => {
    for (const argv of [
      ["rerun"],
      ["rerun", "sendMail"],
      ["list", "sendMail", "a"],
      ["list", "--limit", "0"],
      ["pause"],
    ]) {
      const { code, text, calls } = await run(argv);
      expect({ argv, code, calls }).toEqual({ argv, code: 1, calls: [] });
      expect(text).toContain(jobUsage);
    }
  });
});
