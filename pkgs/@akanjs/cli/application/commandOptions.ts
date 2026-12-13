import type { App } from "@akanjs/devkit/commandDecorators";
import { getMobileTargetChoices, MOBILE_ENVS } from "@akanjs/devkit/mobile";

const targetChoices = async ({ app }: { app: App }) => await getMobileTargetChoices(app);

export const writeOption = { desc: "write code generation", default: true } as const;

export const nativeTargetOption = {
  desc: "native target name (a key of native.targets) or all",
  ask: "Select native target",
  enum: targetChoices,
};

export const oneNativeTargetOption = {
  desc: "native target name (a key of native.targets)",
  ask: "Select native target",
  enum: targetChoices,
};

export const releaseEnvOption = { enum: MOBILE_ENVS, desc: "backend environment", default: "main" } as const;

export const allowLocalOption = (what: string) =>
  ({ flag: "l", desc: `allow ${what} with --env local`, default: false }) as const;

export const publicEnvOption = (what: string) =>
  ({
    flag: "u",
    desc: `the AKAN_PUBLIC_* ${what} inlines, exactly: a JSON map of them, or a store build's bundle.json that recorded them`,
    nullable: true,
  }) as const;

export const hostOption = {
  desc: "host of the cloud to target (default: cloud.host of the root akan.config.ts, else Akan Cloud)",
  nullable: true,
} as const;

export const subspaceOption = (whose: string) =>
  ({ desc: `the subspace whose project ${whose}`, nullable: true }) as const;
