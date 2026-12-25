import { akanNativeGlobal } from "./boot.ts";

/**
 * Android may end the app behind the camera or a file dialog, and hands the result to the next process, whose page
 * never asked. The call leaves this mark with the dialog, and whoever takes the result shows the same one: the name
 * the caller gave, and who is signed in, so that nobody gets what another person chose.
 */
export const restoreMark = (restoreKey: string): string =>
  JSON.stringify([akanNativeGlobal().person?.() ?? "", restoreKey]);

/** The options as the host gets them: a host that keeps no results is not told of the key. */
export function markedOptions<T extends { restoreKey?: string }>(options: T, keepsResults: boolean): T;
export function markedOptions<T extends { restoreKey?: string }>(
  options: T | undefined,
  keepsResults: boolean,
): T | undefined;
export function markedOptions<T extends { restoreKey?: string }>(options: T | undefined, keepsResults: boolean) {
  if (options?.restoreKey === undefined) return options;
  const { restoreKey, ...rest } = options;
  return keepsResults ? { ...rest, restoreKey: restoreMark(restoreKey) } : rest;
}
