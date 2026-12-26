import { createHash } from "node:crypto";
import { type BaseEnv, type Environment, getEnv } from "akanjs/base";
import { bearerTokenOf, Logger } from "akanjs/common";
import { Err } from "../lib/dict";
import { expiredJwtClaims, jwtVerify } from "./jwt";

interface ResolvedToken {
  appName: string;
  environment: Environment;
}
const isOwnToken = (claims: { appName?: unknown; environment?: unknown }) =>
  claims.appName === getEnv().appName && claims.environment === getEnv().environment;

const isOfSomeoneElse = (claims: object, former: object) =>
  ["self", "me"].some((key) => {
    const [id, formerId] = [claims, former].map(
      (one) => (one as Record<string, { id?: unknown } | undefined>)[key]?.id,
    );
    return !!id && !!formerId && id !== formerId;
  });

export const resolveJwt = async <Resolved extends ResolvedToken>(
  secret: string,
  authorization: string | undefined,
  defaultResolved: Resolved,
  afterExpiry?: string,
): Promise<Resolved> => {
  // McpAuth's parse, exactly: a token read here that /mcp's gate ignores would skip its aud and expiry checks.
  const token = bearerTokenOf(authorization);
  if (!token) return defaultResolved;
  try {
    const resolved = (await jwtVerify(token, secret)) as Resolved;
    return isOwnToken(resolved) ? resolved : defaultResolved;
  } catch (e) {
    //? Security: only this app's own expired token yields, and never to someone else who signed in since in that browser.
    const expired = afterExpiry ? expiredJwtClaims(e) : null;
    if (expired && isOwnToken(expired)) {
      const renewed = await resolveJwt(secret, afterExpiry, defaultResolved);
      return isOfSomeoneElse(renewed, expired) ? defaultResolved : renewed;
    }
    const message = e instanceof Error ? e.message : String(e);
    Logger.verbose(`failed to verify a bearer token: ${message}`);
    return defaultResolved;
  }
};

const generateHexStringFromSeed = (seed: string, length = 256) => {
  let hexString = "";
  let currentSeed = seed;
  while (hexString.length < length * 2) {
    const hash = createHash("sha256").update(currentSeed).digest("hex");
    hexString += hash;
    currentSeed = hash;
  }
  return hexString.substring(0, length * 2);
};

export const generateJwtSecret = (
  appName: string,
  environment: BaseEnv["environment"],
  repoWideSeed = "jwt-secret",
) => {
  const seed = `${appName}-${environment}-${repoWideSeed}`;
  return generateHexStringFromSeed(seed);
};

export const resolveJwtSecret = (
  appName: string,
  environment: BaseEnv["environment"],
  configuredSecret?: string,
  repoWideSeed?: string,
) =>
  process.env.JWT_SECRET ??
  configuredSecret ??
  generateJwtSecret(appName, environment, repoWideSeed ?? getEnv().repoName);

// The derived fallback is seeded from names anyone can read off a URL or a repo, so outside a developer's machine
// it is a forgeable admin token, not a secret. Refused at boot rather than warned: a warning is read after the leak.
export const assertJwtSecretConfigured = ({
  operationMode,
  configuredSecret,
}: {
  operationMode: BaseEnv["operationMode"];
  configuredSecret?: string;
}) => {
  if (operationMode === "local" || process.env.JWT_SECRET || configuredSecret) return;
  throw new Err("util.error.jwtSecretRequired");
};

export interface HostSource {
  hostname?: string | readonly string[] | null;
}

const namesOf = (hostname: HostSource["hostname"]) => {
  const values = typeof hostname === "string" ? [hostname] : (hostname ?? []);
  return values.map((host) => host.trim()).filter((host) => host.length > 0);
};

const fallbackHost = () => {
  const env = getEnv();
  return env.operationMode === "local" ? "localhost" : `${env.appName}-${env.environment}.${env.serveDomain}`;
};

// The first name is what links and the issuer use. The rest only name other hosts this server answers.
export const generateHosts = (options: HostSource) => {
  const fromEnv = process.env.HOST_NAME?.trim();
  if (fromEnv) return [fromEnv];
  const configured = namesOf(options.hostname);
  return configured.length ? configured : [fallbackHost()];
};

export const generateHost = (options: HostSource) => generateHosts(options)[0] ?? fallbackHost();
