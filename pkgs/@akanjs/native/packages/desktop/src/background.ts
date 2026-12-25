export interface DesktopBackgroundWork {
  /** The handler of the app's background.ts: "transfer", "schedule". */
  kind: string;
  name?: string;
  data: Record<string, unknown>;
  limitMs?: number;
}

export type DesktopBackgroundOutcome = "new" | "none" | "failed";

/** The app's page without a window (background plugin), for the plugins with something to tell when no page listens. */
export interface DesktopBackground {
  handles(kind: string): boolean;
  run(work: DesktopBackgroundWork): Promise<DesktopBackgroundOutcome>;
}

let background: DesktopBackground | null = null;

export function setDesktopBackground(next: DesktopBackground | null): void {
  background = next;
}

export function desktopBackgroundFor(kind: string): DesktopBackground | null {
  return background?.handles(kind) ? background : null;
}
