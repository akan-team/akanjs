import { getCurrentWindow } from "@akanjs/native/plugins/window";
import { useEffect } from "react";

export const COMPANION_WINDOW = {
  path: "/companion",
  width: 96,
  height: 96,
  minWidth: 96,
  minHeight: 96,
  frameless: true,
  transparent: true,
  alwaysOnTop: true,
  skipTaskbar: true,
  focusable: false,
  visibleOnAllWorkspaces: true,
  auxiliary: true,
} as const;

export function Companion() {
  useEffect(() => {
    document.documentElement.classList.add("companion");
    return () => document.documentElement.classList.remove("companion");
  }, []);
  return (
    <div className="companion" data-akan-native-drag-region="deep">
      <span className="companion-figure" />
      <button className="companion-close" aria-label="Close" onClick={() => void getCurrentWindow().close()}>
        ×
      </button>
    </div>
  );
}
