import type { AppInfo, LibInfo } from "akanjs";

export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: { appName: string }) {
  return {
    filename: "Task.Unit.tsx",
    content: `import { type cnst, usePage } from "@apps/${dict.appName}/client";
import { cn, type ModelProps } from "akanjs/client";
import { badgeRecipe, Layout } from "akanjs/ui";

// ===== Task.Unit.tsx =====
// Convention: lib/<module>/ — PascalCase .tsx, Unit suffix = card/list-item component.
// Unit receives LightModel as props via the ModelProps<modelName, LightModelType> generic from akanjs/client.
// Wraps content in Layout.Unit — Akan.js convention for navigable cards in a list.
// Uses usePage().l() for i18n — the framework convention for dictionary-based translations.
// Enum values are accessed via l("taskStatus.todo") — dotted path to dictionary enum keys.
// Invoked by Akan's data-loading zone chain: Task.Zone → Load.Units → Task.Unit.

interface CardProps extends ModelProps<"task", cnst.LightTask> {
  className?: string;
}

export const Card = ({ task, className, href }: CardProps) => {
  const { l } = usePage();
  const statusBadge = {
    todo: badgeRecipe({ variant: "default" }),
    inProgress: badgeRecipe({ variant: "primary" }),
    completed: badgeRecipe({ variant: "success" }),
  }[task.status];

  return (
    <Layout.Unit
      className={cn(
        "jelly-glass ease-jelly block rounded-box p-5 transition-transform duration-300 hover:-translate-y-0.5",
        className,
      )}
      href={href}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="font-semibold text-foreground">{task.title}</span>
        <span className={cn(statusBadge, "shrink-0")}>{l(\`taskStatus.\${task.status}\`)}</span>
      </div>
      {task.due && (
        <div className="mt-2 text-xs text-foreground/60">
          {l("task.taskDueLabel")} {task.due.toDate().toLocaleDateString()}
        </div>
      )}
    </Layout.Unit>
  );
};

// ---- Expandable additional fields: ----
// Mini: smaller inline display (tag, chip style)
// export const Mini = ({ task, className }: CardProps) => {
//   const { l } = usePage();
//   return (
//     <span className={cn("inline-flex items-center gap-1 text-sm", className)}>
//       <span className={badgeRecipe({ size: "xs" })}>{l(\`taskStatus.\${task.status}\`)}</span>
//       {task.title}
//     </span>
//   );
// };
`,
  };
}
