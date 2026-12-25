import { type cnst, usePage } from "@libs/shared/client";
import { badgeRecipe } from "@libs/util/ui";
import { cn } from "akanjs/client";

interface RowProps {
  className?: string;
  passkey: cnst.LightPasskey;
}
export const Row = ({ className, passkey }: RowProps) => {
  const { l } = usePage();
  const { name, backedUp, createdAt, lastUsedAt } = passkey;
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <div className="flex items-center gap-2">
        <span className="truncate font-medium">{name}</span>
        {backedUp ? <span className={badgeRecipe({ size: "sm" })}>{l("passkey.backedUp")}</span> : null}
      </div>
      <div className="text-sm text-muted-foreground">
        {l("passkey.added", { date: createdAt.format("YYYY-MM-DD") })},{" "}
        {lastUsedAt ? l("passkey.lastUsed", { date: lastUsedAt.format("YYYY-MM-DD") }) : l("passkey.neverUsed")}
      </div>
    </div>
  );
};
