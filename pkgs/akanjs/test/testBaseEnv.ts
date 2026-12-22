import { afterAll } from "bun:test";
import { type BaseEnv, resetEnvCache } from "akanjs/base";

const TEST_BASE_ENV_KEYS = [
  "AKAN_PUBLIC_APP_NAME",
  "AKAN_PUBLIC_REPO_NAME",
  "AKAN_PUBLIC_SERVE_DOMAIN",
  "AKAN_PUBLIC_ENV",
  "AKAN_PUBLIC_OPERATION_MODE",
] as const;

export const testBaseEnvOf = (appName: string): BaseEnv => ({
  repoName: process.env.AKAN_PUBLIC_REPO_NAME ?? "akanjs",
  serveDomain: process.env.AKAN_PUBLIC_SERVE_DOMAIN ?? "akanjs.com",
  appName,
  environment: "testing",
  operationMode: "local",
});

export const publishTestBaseEnv = (env: BaseEnv) => {
  process.env.AKAN_PUBLIC_APP_NAME = env.appName;
  process.env.AKAN_PUBLIC_REPO_NAME = env.repoName;
  process.env.AKAN_PUBLIC_SERVE_DOMAIN = env.serveDomain;
  process.env.AKAN_PUBLIC_ENV = env.environment;
  process.env.AKAN_PUBLIC_OPERATION_MODE = env.operationMode;
};

export const configureTestEnv = (appName = process.env.AKAN_TEST_TARGET_NAME ?? "test") => {
  const previous = TEST_BASE_ENV_KEYS.map((key) => [key, process.env[key]] as const);
  publishTestBaseEnv(testBaseEnvOf(appName));
  resetEnvCache();
  afterAll(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    resetEnvCache();
  });
};
