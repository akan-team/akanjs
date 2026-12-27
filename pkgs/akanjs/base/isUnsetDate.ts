/** Whether a date is the -1, the last millisecond of 1969, that a required one holds until somebody chooses it. */
export const isUnsetDate = (value: unknown): boolean =>
  typeof value === "object" && value !== null && value.valueOf() === -1;
