import { cn } from "akanjs/client";

interface SparklineProps {
  className?: string;
  values: number[];
}
export const Sparkline = ({ className, values }: SparklineProps) => {
  if (values.length < 2) return null;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  const points = values
    .map((value, idx) => `${(idx / (values.length - 1)) * 100},${23 - ((value - min) / span) * 22}`)
    .join(" ");
  return (
    <svg className={cn("w-full", className)} viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
};
