import { defineRule, stringTextVisitor } from "../ruleKit";
import { daisyuiColorSlot } from "./noDaisyuiColorSlot";

// Bare words that collide with Tailwind or app classes (`card`, `input`, `badge`, `btn`, `divider`) are not matched.
export const daisyuiComponentClass =
  /(?:^|[\s"'`{([:!])(?:btn-(?:primary|secondary|accent|neutral|info|success|warning|error|ghost|link|outline|square|circle|wide|block|xs|sm|md|lg)|badge-(?:primary|secondary|accent|neutral|info|success|warning|error|ghost|outline)|alert-(?:info|success|warning|error)|input-(?:bordered|primary|secondary|accent|ghost|error)|select-(?:bordered|primary|ghost)|textarea-(?:bordered|primary|ghost)|checkbox-(?:primary|secondary|accent)|toggle-(?:primary|secondary|accent)|loading-(?:spinner|dots|ring|ball|bars|infinity)|card-(?:body|title|actions)|modal-(?:box|action|backdrop)|collapse-(?:title|content|arrow|plus)|dropdown-(?:content|end|start|hover)|stat-(?:title|value|desc)|tabs-(?:boxed|lifted|bordered)|tab-active|menu-(?:title|dropdown)|steps-(?:horizontal|vertical)|join-item|mockup-(?:code|phone|browser|window)|drawer-(?:side|content|toggle))(?:[\s"'`})\]:/!,]|$)/;

export const noDaisyuiLegacyClass = defineRule(
  "warn",
  {
    component:
      "daisyUI legacy class - daisyUI was removed, so this renders unstyled unless your own CSS defines it. Otherwise use akanjs/ui components and recipes (Button, buttonRecipe, badgeRecipe, ...) with semantic tokens instead.",
  },
  (context) =>
    stringTextVisitor((node, text) => {
      // A string carrying a colour slot too is no-daisyui-color-slot's; this warning surfaces once that error is fixed.
      if (daisyuiComponentClass.test(text) && !daisyuiColorSlot.test(text))
        context.report({ node, messageId: "component" });
    }),
);
