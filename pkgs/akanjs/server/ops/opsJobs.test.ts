import { describe, expect, test } from "bun:test";
import { Logger } from "akanjs/common";
import { type OpsJobState, OpsJobs } from "./opsJobs";

interface TestJob extends OpsJobState {
  status: "running" | "done" | "failed";
}

const jobOf = (id: string): TestJob => ({ id, status: "running", startedAt: new Date().toISOString() });

describe("OpsJobs", () => {
  test("runs one job at a time and refuses a repeated id", async () => {
    const jobs = new OpsJobs<TestJob>("OpsJobsTest", "Test job");
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    const started = jobs.start(jobOf("a"), async (job) => {
      await held;
      job.status = "done";
    });
    expect(started).toMatchObject({ id: "a", status: "running" });
    expect(jobs.start(jobOf("b"), async () => undefined)).toBe("busy");
    release();
    await jobs.idle();
    expect(jobs.get("a")).toMatchObject({ status: "done", finishedAt: expect.any(String) });
    expect(jobs.start(jobOf("a"), async () => undefined)).toBe("exists");
    expect(jobs.get("missing")).toBeNull();
  });

  test("marks a job that throws as failed, with the message, and logs it", async () => {
    const logged: string[] = [];
    const removeSink = Logger.addSink(({ level, plainMessage }) => {
      if (level === "error") logged.push(plainMessage);
    });
    try {
      const jobs = new OpsJobs<TestJob>("OpsJobsTest", "Test job");
      jobs.start(jobOf("broken"), async () => {
        throw new Error("disk full");
      });
      await jobs.idle();
      expect(jobs.get("broken")).toMatchObject({ status: "failed", error: "disk full" });
    } finally {
      removeSink();
    }
    expect(logged.some((line) => line.includes("Test job broken failed: disk full"))).toBe(true);
  });

  test("forgets the oldest jobs past the remembered count", async () => {
    const jobs = new OpsJobs<TestJob>("OpsJobsTest", "Test job");
    for (let idx = 0; idx <= OpsJobs.maxRemembered; idx++) {
      jobs.start(jobOf(`j${idx}`), async () => undefined);
      await jobs.idle();
    }
    expect(jobs.get("j0")).toBeNull();
    expect(jobs.get(`j${OpsJobs.maxRemembered}`)).not.toBeNull();
  });
});
