export interface MobileWriteOptions {
  write?: boolean;
}
export interface MobileReleaseGate {
  allowLocalRelease?: boolean;
}

export const assertReleaseEnv = (command: string, env: string, allowLocalRelease: boolean) => {
  if (env === "local" && !allowLocalRelease)
    throw new Error(
      `${command} --env local is blocked. Pass allowLocalRelease only for explicit local release testing.`,
    );
};
