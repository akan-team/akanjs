// macOS and Linux: the process group a child leads (a ctx.spawn child, the carried server), and the helper that ends such
// groups once this process is gone, whatever ended it.

/** What a child gets between SIGTERM and SIGKILL when its page or the app ends. */
export const REAP_GRACE = 2000;

const REAPER = `groups=""
while IFS=" " read -r op id; do
  case "$op" in
    add) groups="$groups $id" ;;
    del) kept=""; for g in $groups; do [ "$g" = "$id" ] || kept="$kept $g"; done; groups=$kept ;;
  esac
done
[ -n "$groups" ] || exit 0
for g in $groups; do kill -TERM "-$g" 2>/dev/null; done
sleep "$AKAN_NATIVE_REAP_GRACE"
for g in $groups; do kill -KILL "-$g" 2>/dev/null; done
exit 0`;

/** Signals every process left in the group `pid` leads. */
export const endGroup = (pid: number, signal: NodeJS.Signals) => {
  try {
    process.kill(-pid, signal);
  } catch {
    // ESRCH: nothing is left in the group.
  }
};

/** The process groups the helper ends once this process is gone; the helper starts with the first of them. */
export function createReaper(grace: number) {
  let helper: { proc: Bun.Subprocess<"pipe", "ignore", "ignore">; alive: boolean } | undefined;
  const groups = new Set<number>();
  const tell = (line: string) => {
    if (!helper?.alive) {
      const proc = Bun.spawn(["/bin/sh", "-c", REAPER], {
        stdin: "pipe",
        stdout: "ignore",
        stderr: "ignore",
        env: { PATH: "/usr/bin:/bin", AKAN_NATIVE_REAP_GRACE: String(grace / 1000) },
        //? A session of its own: a signal sent to the app's process group must not end the helper before the app.
        detached: true,
      });
      proc.unref();
      const started = { proc, alive: true };
      void proc.exited.then(() => {
        started.alive = false;
      });
      helper = started;
      for (const group of groups) proc.stdin.write(`add ${group}\n`);
    }
    helper.proc.stdin.write(line);
    helper.proc.stdin.flush();
  };
  return {
    add(group: number) {
      groups.add(group);
      tell(`add ${group}\n`);
    },
    drop(group: number) {
      if (groups.delete(group)) tell(`del ${group}\n`);
    },
  };
}
