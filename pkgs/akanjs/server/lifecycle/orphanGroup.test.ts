import { afterEach, describe, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TestFolders } from "../../test/testFolders";

//? A container whose PID 1 reaps no orphans keeps an ended one as a zombie (Z), which still answers signal 0; one that
//? is being reaped is X for a moment.
const zombie = (pid: number) => {
  try {
    return /^[ZX]/.test(readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1] ?? "");
  } catch {
    //? On Linux the entry is missing only once the process was reaped, after it answered signal 0; macOS has no /proc.
    return process.platform === "linux";
  }
};

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return !zombie(pid);
  } catch {
    return false;
  }
};

const gone = async (pids: number[], timeoutMs = 10_000) => {
  const until = Date.now() + timeoutMs;
  while (pids.some(alive)) {
    if (Date.now() >= until) return false;
    await Bun.sleep(50);
  }
  return true;
};

describe.skipIf(process.platform === "win32")("OrphanGroup", () => {
  let dir = "";
  let leftovers: number[] = [];

  afterEach(() => {
    for (const pid of leftovers.splice(0))
      try {
        process.kill(pid, "SIGKILL");
      } catch {}
    if (dir) TestFolders.removeNow(dir);
    dir = "";
  });

  const lead = async ({ leads, adoptedElsewhere = false }: { leads?: boolean; adoptedElsewhere?: boolean }) => {
    dir = mkdtempSync(join(tmpdir(), "orphan-group-"));
    const script = join(dir, "leader.ts");
    const mainCopy = join(dir, "selfExec.ts");
    copyFileSync(join(import.meta.dir, "../selfExec.ts"), mainCopy);
    writeFileSync(
      script,
      [
        `import { OrphanGroup } from ${JSON.stringify(join(import.meta.dir, "orphanGroup.ts"))};`,
        `import { SelfExec } from ${JSON.stringify(mainCopy)};`,
        adoptedElsewhere ? "SelfExec.adopt();" : "",
        `const quiet = Bun.spawn(["sleep", "60"]);`,
        `const stubborn = Bun.spawn(["sh", "-c", "trap '' TERM; exec sleep 60"]);`,
        `console.info(JSON.stringify([quiet.pid, stubborn.pid]));`,
        `setTimeout(() => OrphanGroup.exit(0, { ${leads === undefined ? "" : `leads: ${leads}, `}graceMs: 300 }), 200);`,
      ].join("\n"),
    );
    const leader = Bun.spawn([process.execPath, script], {
      detached: true,
      env: { ...process.env, ...(adoptedElsewhere ? { BUN_BE_BUN: "1" } : {}) },
      stdout: "pipe",
      stderr: "inherit",
    });
    const pids = JSON.parse((await new Response(leader.stdout).text()).trim()) as number[];
    leftovers = pids;
    await leader.exited;
    return pids;
  };

  test("a group leader ends what it started, a SIGTERM-deaf one too, and then itself", async () => {
    const pids = await lead({ leads: true });
    expect(await gone(pids)).toBe(true);
  });

  test("a process that is no carried server leaves what it started alone", async () => {
    const pids = await lead({ leads: false });
    expect(pids.every(alive)).toBe(true);
  });

  test("a carried server leads its group though another copy of SelfExec adopted it, as a built main.js does", async () => {
    const pids = await lead({ adoptedElsewhere: true });
    expect(await gone(pids)).toBe(true);
  });
});
