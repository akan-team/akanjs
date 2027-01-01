"use client";
import { cn, usePage } from "akanjs/client";
import type { PendingApproval } from "use-agentic";
import { Button } from "../Button";
import { createOverridable } from "../UiOverride";

export interface ApprovalProps {
  className?: string;
  approval: PendingApproval;
}

export const DefaultApproval = ({ className, approval }: ApprovalProps) => {
  const { l } = usePage();
  return (
    <div
      aria-label={approval.message}
      className={cn("flex flex-col gap-2 border-t border-warning/30 bg-warning/10 px-4 py-3", className)}
      role="group"
    >
      <p className="text-sm">{approval.message}</p>
      {Object.keys(approval.args).length ? (
        <pre
          aria-label={approval.message}
          className="scrollbar-thin max-h-48 overflow-auto rounded-field bg-background/60 p-2 font-mono text-xs wrap-anywhere whitespace-pre-wrap"
          role="region"
          tabIndex={0}
        >
          {JSON.stringify(approval.args, null, 2)}
        </pre>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button onClick={() => approval.reject()} size="xs" variant="ghost">
          {l("base.decline")}
        </Button>
        <Button onClick={approval.approve} size="xs">
          {l("base.approve")}
        </Button>
      </div>
    </div>
  );
};

export default createOverridable("AgentApproval", DefaultApproval);
