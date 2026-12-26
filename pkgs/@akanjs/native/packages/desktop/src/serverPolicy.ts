/** How the launcher keeps the server running: server.json's, and desktop.server's in a config (cli desktop-server.ts). */
export interface ServerPolicy {
  /** Crashes in a row before the launcher gives up, MAX_FAILURES unless named; "forever" never gives up. */
  restart?: number | "forever";
  /** The health route asked every `intervalMs` once the server is ready; `failures` missed in a row restart it. */
  watchdog?: { intervalMs: number; failures: number };
}

export interface ServerPolicyResult {
  policy: ServerPolicy;
  problems: string[];
}

/** @internal */
export const WATCHDOG_DEFAULTS = { intervalMs: 10_000, failures: 3 } as const;

const WATCHDOG_PROBLEM = "watchdog must be { intervalMs, failures }, both whole numbers from 1";

/** The policy `raw` names, and what is wrong with the rest of it, by key. */
export function serverPolicyOf(raw: { restart?: unknown; watchdog?: unknown }): ServerPolicyResult {
  const policy: ServerPolicy = {};
  const problems: string[] = [];
  const positive = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0;
  const { restart, watchdog } = raw;
  if (restart === "forever" || positive(restart)) policy.restart = restart;
  else if (restart !== undefined) problems.push('restart must be "forever" or a count of crashes in a row from 1');
  const { intervalMs, failures } = (watchdog ?? {}) as { intervalMs?: unknown; failures?: unknown };
  if (positive(intervalMs) && positive(failures)) policy.watchdog = { intervalMs, failures };
  else if (watchdog !== undefined) problems.push(WATCHDOG_PROBLEM);
  return { policy, problems };
}

/** @internal */
export function serverPolicyOfSetting(raw: { restart?: unknown; watchdog?: unknown }): ServerPolicyResult {
  const { restart, watchdog } = raw;
  if (watchdog === undefined || watchdog === false) return serverPolicyOf({ restart });
  const options = watchdog === true ? {} : watchdog;
  const named =
    typeof options === "object" && options !== null && !Array.isArray(options)
      ? Object.entries(options).filter(([, value]) => value !== undefined)
      : null;
  const known = named?.every(([key]) => key in WATCHDOG_DEFAULTS);
  const { policy, problems } = serverPolicyOf({
    restart,
    watchdog: named && known ? { ...WATCHDOG_DEFAULTS, ...Object.fromEntries(named) } : null,
  });
  return {
    policy,
    problems: problems.map((problem) =>
      problem === WATCHDOG_PROBLEM
        ? "watchdog must be true or { intervalMs, failures }, whole numbers from 1"
        : problem,
    ),
  };
}
