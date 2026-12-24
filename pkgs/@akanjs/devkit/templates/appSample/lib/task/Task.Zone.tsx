import type { AppInfo, LibInfo } from "akanjs";

export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: { appName: string }) {
  return {
    filename: "Task.Zone.tsx",
    content: `"use client";
import { type cnst, Task } from "@apps/${dict.appName}/client";
import type { ClientInit, ClientView } from "akanjs/fetch";
import { Load } from "akanjs/ui";
import type { ReactNode } from "react";

// ===== Task.Zone.tsx =====
// Convention: lib/<module>/ — PascalCase .tsx, Zone suffix = composition layer between pages and UI.
// Zone components use Load.Units / Load.View from akanjs/ui — the framework convention for data-bound zones.
// Takes ClientInit / ClientView props from page loader — data is fetched server-side.
// Markup that needs no function comes in as a ReactNode, such as \`empty\`: the page draws it on the server.
// Invoked directly from page components: <Task.Zone.Card init={...} />, <Task.Zone.View view={...} />.

interface CardProps {
  className?: string;
  init: ClientInit<"task", cnst.LightTask>;
  empty?: ReactNode;
}

export const Card = ({ className, init, empty }: CardProps) => {
  return (
    <Load.Units
      className={className}
      init={init}
      empty={empty}
      renderItem={(task) => <Task.Unit.Card key={task.id} task={task} href={\`/task/\${task.id}\`} />}
    />
  );
};

interface ViewProps {
  className?: string;
  view: ClientView<"task", cnst.Task>;
}

export const View = ({ className, view }: ViewProps) => {
  return <Load.View className={className} view={view} renderView={(task) => <Task.View.General task={task} />} />;
};
`,
  };
}
