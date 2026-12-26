// macOS: a Force Touch trackpad's three patterns (native/desktop/src/haptics.rs). It has no plain vibration, and
// Windows and Linux have nothing for an app's window to call: the manifest gives those no implementation.
import { choice } from "../../../packages/core/src/args.ts";
import { defineDesktopPlugin } from "../../../packages/desktop/src/plugin.ts";
import type { HapticsApi, ImpactStyle, NotificationType } from "./index.ts";

/** NSHapticFeedbackPattern; alignment is the lightest and levelChange the strongest. */
const PATTERN = { generic: 0, alignment: 1, levelChange: 2 };

const IMPACT: Record<ImpactStyle, number> = {
  light: PATTERN.alignment,
  soft: PATTERN.alignment,
  medium: PATTERN.generic,
  rigid: PATTERN.generic,
  heavy: PATTERN.levelChange,
};

const NOTIFICATION: Record<NotificationType, number> = {
  success: PATTERN.generic,
  warning: PATTERN.levelChange,
  error: PATTERN.levelChange,
};

export default defineDesktopPlugin<HapticsApi>({
  id: "haptics",
  methods: {
    async impact(options, ctx) {
      const style = choice(options?.style, ["light", "medium", "heavy", "soft", "rigid"], "medium", "style");
      await ctx.shell("haptics.perform", { pattern: IMPACT[style] });
    },
    async notification(options, ctx) {
      const type = choice(options?.type, ["success", "warning", "error"], "success", "type");
      await ctx.shell("haptics.perform", { pattern: NOTIFICATION[type] });
    },
    async selection(_args, ctx) {
      await ctx.shell("haptics.perform", { pattern: PATTERN.alignment });
    },
  },
});
