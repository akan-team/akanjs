import type { SerializedArg } from "akanjs/signal";

export const classifyArgs = (args: SerializedArg[]) => {
  const paramArgs: SerializedArg[] = [];
  const searchArgs: SerializedArg[] = [];
  const bodyArgs: SerializedArg[] = [];
  const uploadArgs: SerializedArg[] = [];
  args.forEach((arg) => {
    if (arg.type === "param") paramArgs.push(arg);
    else if (arg.type === "search") searchArgs.push(arg);
    else if (arg.type === "body" && arg.refName === "Upload") uploadArgs.push(arg);
    else if (arg.type === "body") bodyArgs.push(arg);
    else if (arg.type === "upload") uploadArgs.push(arg);
  });
  return { paramArgs, searchArgs, bodyArgs, uploadArgs };
};
