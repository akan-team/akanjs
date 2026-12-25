export type DurationUnit = "hour" | "minute" | "second";

export interface DurationPart {
  unit: DurationUnit;
  value: number;
}

export const durationParts = (ms: number): DurationPart[] => {
  const total = Number.isFinite(ms) ? Math.max(0, Math.round(ms / 1000)) : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours)
    return minutes
      ? [
          { unit: "hour", value: hours },
          { unit: "minute", value: minutes },
        ]
      : [{ unit: "hour", value: hours }];
  if (minutes)
    return seconds && total < 600
      ? [
          { unit: "minute", value: minutes },
          { unit: "second", value: seconds },
        ]
      : [{ unit: "minute", value: minutes }];
  return [{ unit: "second", value: seconds }];
};
