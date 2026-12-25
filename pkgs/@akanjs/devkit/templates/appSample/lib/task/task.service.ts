import type { AppInfo, LibInfo } from "akanjs";

export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: { appName: string }) {
  return `import { dayjs } from "akanjs/base";
import type { DataInputOf } from "akanjs/document";
import { serve } from "akanjs/service";
import * as db from "../db";

export class TaskService extends serve(db.task, () => ({})) {
  override _preCreate(data: DataInputOf<db.TaskInput, db.Task>): DataInputOf<db.TaskInput, db.Task> {
    return {
      ...data,
      workHistory: [{ action: "created", at: dayjs(), note: "" }],
    };
  }

  async startTask(taskId: string) {
    const task = await this.getTask(taskId);
    return await task.start().save({ refuseOverwrite: true });
  }

  async completeTask(taskId: string) {
    const task = await this.getTask(taskId);
    return await task.complete().save({ refuseOverwrite: true });
  }
}
`;
}
