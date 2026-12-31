type Env = Record<string, string | undefined>;

interface PositiveNumberOptions {
  integer?: boolean;
  env?: Env;
}

interface OctalModeOptions {
  value?: string;
  fallback?: number;
  warn?: (message: string) => void;
}

const flagOf = (name: string) => process.env[name]?.trim().toLowerCase();

export const isEnvEnabled = (...names: string[]) =>
  names.some((name) => {
    const flag = flagOf(name);
    return flag === "1" || flag === "true";
  });

export const isEnvOff = (...names: string[]) =>
  names.some((name) => {
    const flag = flagOf(name);
    return flag === "0" || flag === "false";
  });

export const envList = (name: string) =>
  process.env[name]
    ?.split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

export const envPositiveNumber = (name: string, { integer = false, env = process.env }: PositiveNumberOptions = {}) => {
  const raw = env[name]?.trim();
  if (!raw) return null;
  const parsed = Number(raw);
  if (integer ? !Number.isInteger(parsed) : !Number.isFinite(parsed)) return null;
  return parsed > 0 ? parsed : null;
};

export const envOctalMode = (
  name: string,
  { value = process.env[name], fallback = 0o600, warn = () => undefined }: OctalModeOptions = {},
) => {
  const raw = value?.trim();
  if (!raw) return fallback;
  const mode = /^[0-7]{3,4}$/.test(raw) ? Number.parseInt(raw, 8) : 0;
  if (mode > 0 && mode <= 0o777) return mode;
  warn(`${name}="${raw}" is not an octal mode such as 640; using ${fallback.toString(8)}`);
  return fallback;
};

//? `akan start` sets the key on a server it boots beside the first base build, which renames its artifact in last.
export const awaitsDevArtifact = (env: Env = process.env) => env.AKAN_DEV_AWAIT_ARTIFACT === "1";

//? `akan start` sets the key on a server it starts once a pages build has followed the base build's.
export const awaitsDevReplay = (env: Env = process.env) => env.AKAN_DEV_AWAIT_REPLAY === "1";

//? `akan start` sets the key on a server that is to name its waiting migrations: each id with when its file came here,
//? which a disk tells in parts of a millisecond, and no "createdAt" of Postgres compares with those.
export const devMigrationArrivals = (env: Env = process.env) => {
  if (!env.AKAN_DEV_MIGRATIONS) return null;
  const arrivals = Object.entries(JSON.parse(env.AKAN_DEV_MIGRATIONS) as Record<string, number>);
  return new Map(arrivals.map(([id, at]) => [id, Math.ceil(at)]));
};
