import { getEnv } from "akanjs/base";

export const refreshAttemptKey = (scope: "user" | "admin") => `${scope}RefreshAttempt:${getEnv().appName}`;
