export const hostGitArgs = (args: string[]): string[] => [
  "git",
  "-c",
  "core.fsmonitor=",
  "-c",
  "core.hooksPath=/dev/null",
  ...args,
];
