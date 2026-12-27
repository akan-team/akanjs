export interface DesktopBackgroundWork {
  /** The handler of the app's background.ts: "transfer", "schedule". */
  kind: string;
  name?: string;
  data: Record<string, unknown>;
  limitMs?: number;
}

export type DesktopBackgroundOutcome = "new" | "none" | "failed";

/** Of one `schedule` handler, as the build read it: minutes. */
export interface DesktopScheduleEntry {
  every: number;
  charging?: boolean;
}

/** The app's page without a window (background plugin), for the plugins with something to tell when no page listens. */
export interface DesktopBackground {
  /** The names of its `schedule` handlers. */
  readonly schedule: Readonly<Record<string, DesktopScheduleEntry>>;
  handles(kind: string): boolean;
  run(work: DesktopBackgroundWork): Promise<DesktopBackgroundOutcome>;
  /** Whether it opened this window, on its way out too. */
  opened(window: number): Promise<boolean>;
}

let background: DesktopBackground | null = null;

export function setDesktopBackground(next: DesktopBackground | null): void {
  background = next;
}

export function desktopBackgroundFor(kind: string): DesktopBackground | null {
  return background?.handles(kind) ? background : null;
}

export async function isBackgroundPage(window: number): Promise<boolean> {
  return (await background?.opened(window)) ?? false;
}
