import type { AppInfo, LibInfo } from "akanjs";

export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: { appName: string }) {
  return `import { LocalOrSignedIn } from "@apps/${dict.appName}/srvkit";
import { endpoint, internal, None, Public, slice } from "akanjs/signal";

import * as cnst from "../cnst";
import * as srv from "../srv";

export class TaskInternal extends internal(srv.task, ({ interval }) => ({})) {}

// root is the generated admin API, which runs any filter with the caller's own arguments: None until you name a guard.
export class TaskSlice extends slice(
  srv.task,
  { guards: { root: None, get: Public, cru: LocalOrSignedIn } },
  (init) => ({
    inPublic: init({ guards: [Public] }).exec(function () {
      return this.taskService.queryAny();
    }),
  }),
) {}

export class TaskEndpoint extends endpoint(srv.task, ({ mutation }) => ({
  startTask: mutation(cnst.Task, { guards: [LocalOrSignedIn] })
    .param("taskId", String)
    .exec(async function (taskId) {
      return await this.taskService.startTask(taskId);
    }),

  completeTask: mutation(cnst.Task, { guards: [LocalOrSignedIn] })
    .param("taskId", String)
    .exec(async function (taskId) {
      return await this.taskService.completeTask(taskId);
    }),
})) {}
`;
}
