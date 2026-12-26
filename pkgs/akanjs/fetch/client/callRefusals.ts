import type { FetchPolicy } from "akanjs/common";
import { AppScope } from "../appScope";
import { RenderScope } from "../renderScope";
import { type ErrorConstructor, restoreRemoteError } from "./remoteError";

//? Thrown before anything is built or sent, so the write never reaches a server that would run it.
export const refuseInApp = (endpoint: string, ErrorCls?: ErrorConstructor) => {
  const app = AppScope.current();
  if (app) throw restoreRemoteError({ error: "base.error.mutationInApp", data: { app, endpoint } }, 400, ErrorCls);
};

export const refuseInRender = (endpoint: string, option?: FetchPolicy, ErrorCls?: ErrorConstructor) => {
  if (RenderScope.active() && !option?.duringRender)
    throw restoreRemoteError({ error: "base.error.mutationInRender", data: { endpoint } }, 400, ErrorCls);
};
