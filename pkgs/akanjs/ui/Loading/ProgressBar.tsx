import { cn } from "akanjs/client";
import type { CSSProperties } from "react";

export interface ProgressBarProps {
  className?: string;
  value: number;
  max: number;
}

// A div track, not `<progress>`: `accent-color` themes only the fill, and no browser rounds the fill.
export const ProgressBar = ({ className, value, max }: ProgressBarProps) => {
  const percent = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div
      aria-valuemax={max}
      aria-valuemin={0}
      aria-valuenow={value}
      className={cn("h-2 w-full overflow-hidden rounded-full bg-muted", className)}
      role="progressbar"
    >
      <div
        className="h-full w-(--progress) rounded-full bg-primary transition-[width] duration-500 ease-out motion-reduce:transition-none starting:w-0"
        style={{ "--progress": `${percent}%` } as CSSProperties}
      />
    </div>
  );
};
