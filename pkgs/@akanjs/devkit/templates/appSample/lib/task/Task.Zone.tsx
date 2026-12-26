import type { AppInfo, LibInfo } from "akanjs";

export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: { appName: string }) {
  return {
    filename: "Task.Zone.tsx",
    content: `"use client";
import { type cnst, Task } from "@apps/${dict.appName}/client";
import type { ClientInit, ClientView } from "akanjs/fetch";
import { Load } from "akanjs/ui";

interface CardProps {
  className?: string;
  init: ClientInit<"task", cnst.LightTask>;
}

export const Card = ({ className, init }: CardProps) => {
  return (
    <Load.Units
      className={className}
      init={init}
      renderEmpty={() => <Task.Unit.Empty />}
      renderItem={(task) => <Task.Unit.Card key={task.id} task={task} href={\`/task/\${task.id}\`} />}
    />
  );
};

interface ViewProps {
  className?: string;
  view: ClientView<"task", cnst.Task>;
}

export const View = ({ className, view }: ViewProps) => {
  return (
    <Load.View
      className={className}
      view={view}
      renderView={(task) => (
        <div className="flex flex-col gap-6">
          <Task.View.General task={task} />
          <div className="flex items-center gap-2">
            {task.status === "todo" && <Task.Util.Start taskId={task.id} />}
            {task.status === "inProgress" && <Task.Util.Complete taskId={task.id} />}
            <Task.Util.Remove taskId={task.id} />
          </div>
        </div>
      )}
    />
  );
};
`,
  };
}
