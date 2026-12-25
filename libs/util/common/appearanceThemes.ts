import { contrastRatio, fitGamut, ink, oklchOf, onColor, towardContrast, white, worstContrast } from "./colorContrast";

export const appearanceModes = ["light", "dark", "system"] as const;
export type AppearanceMode = (typeof appearanceModes)[number];

export const appearanceGroups = ["signature", "solid", "gradient", "assist"] as const;
export type AppearanceGroup = (typeof appearanceGroups)[number];

export type AppearanceAssist = "contrast" | "protan" | "tritan";

export interface AppearancePalette {
  nav: string;
  nav2: string | null;
  selected: string;
  presence: string;
  notification: string;
}

export interface AppearancePreset extends AppearancePalette {
  key: string;
  ko: string;
  en: string;
  group: AppearanceGroup;
  assist: AppearanceAssist | null;
}

export interface AppearanceChoice {
  mode: AppearanceMode;
  preset: string | null;
  palette: AppearancePalette;
}

export interface AppearanceTokens {
  nav: string;
  nav2: string;
  navFg: string;
  sel: string;
  onSel: string;
  notify: string;
  onNotify: string;
  presence: string;
  railRing: string;
  notifyRing: string;
}

export interface ResolvedAppearance {
  light: AppearanceTokens;
  dark: AppearanceTokens;
  assist: AppearanceAssist | null;
  ratio: {
    navText: { light: number; dark: number };
    sel: { light: number; dark: number };
    notify: { light: number; dark: number };
  };
}

export interface AppearanceLook {
  darkBackground: string;
  darkNeutralNav: string;
  darkNeutralSelected: string;
  presence: string;
  notification: string;
  contrastName: string;
  base: {
    key: string;
    ko: string;
    en: string;
    nav: string;
    selected: string;
    darkNav?: string;
    formerKey?: string;
  };
}

//? High contrast lifts hairlines to 3:1 and secondary text to 7:1; the colour-vision themes split the status hues.
const assistTokens: { [assist in AppearanceAssist]: { light: Record<string, string>; dark: Record<string, string> } } =
  {
    contrast: {
      light: { border: "#8e8c93", input: "#6f6d74", "muted-foreground": "#4a4850" },
      dark: { border: "#6e6c74", input: "#8a8890", "muted-foreground": "#c4c2c9" },
    },
    //? Delete stays red here: success is already blue, and Okabe-Ito's vermillion read as an act other than delete.
    protan: {
      light: { success: "#0072b2", open: "#0072b2", destructive: "#c8102e", warning: "#b07800" },
      dark: { success: "#56b4e9", open: "#56b4e9", destructive: "#ff5c6c", warning: "#e6b84a" },
    },
    tritan: {
      light: {
        success: "#00807a",
        open: "#00807a",
        destructive: "#c8102e",
        warning: "#9a5a00",
        "warning-foreground": "#ffffff",
      },
      dark: { success: "#3cc0b4", open: "#3cc0b4", destructive: "#ff5c6c", warning: "#d9a050" },
    },
  };

const hexPattern = /^[0-9a-f]{6}$/;
const isMode = (value: string | undefined): value is AppearanceMode => appearanceModes.some((mode) => mode === value);
const paletteOf = ({ nav, nav2, selected, presence, notification }: AppearancePalette): AppearancePalette => ({
  nav,
  nav2,
  selected,
  presence,
  notification,
});

export const serializeAppearance = ({ mode, preset: key, palette }: AppearanceChoice) => {
  if (key) return `v1.${mode}.${key}`;
  const bare = (hex: string) => hex.slice(1).toLowerCase();
  const { nav, nav2, selected, presence, notification } = palette;
  return ["v1", mode, "c", bare(nav), nav2 ? bare(nav2) : "-", bare(selected), bare(presence), bare(notification)].join(
    ".",
  );
};

export const appearanceSwatchOf = (palette: AppearancePalette, assist: AppearanceAssist | null = null) => ({
  from: palette.nav,
  to: assist === "contrast" ? white : (palette.nav2 ?? palette.selected),
  isSplit: assist === "contrast",
});

export const appearanceShareCode = ({ nav, nav2, selected, presence, notification }: AppearancePalette) =>
  `akan-theme:v1:${[nav2 ? `${nav}>${nav2}` : nav, selected, presence, notification].join(",")}`;

export const parseAppearanceShareCode = (text: string | null | undefined): AppearancePalette | null => {
  const match =
    /akan-theme:v1:(#[0-9a-f]{6})(?:>(#[0-9a-f]{6}))?,(#[0-9a-f]{6}),(#[0-9a-f]{6}),(#[0-9a-f]{6})(?![0-9a-z])/i.exec(
      text ?? "",
    );
  if (!match) return null;
  const [, nav, nav2, selected, presence, notification] = match;
  return {
    nav: nav.toLowerCase(),
    nav2: nav2 ? nav2.toLowerCase() : null,
    selected: selected.toLowerCase(),
    presence: presence.toLowerCase(),
    notification: notification.toLowerCase(),
  };
};

//* A gradient reads only if its weaker end does, so both ends darken together until white clears 4.5:1 on each.
const navTextOf = (ends: string[]) => {
  const fg = worstContrast(white, ends) >= worstContrast(ink, ends) ? white : ink;
  if (worstContrast(fg, ends) >= 4.5) return { ends, fg };
  let lch = ends.map(oklchOf);
  let out = ends;
  while (worstContrast(white, out) < 4.5 && lch.some(([lightness]) => lightness > 0.05)) {
    lch = lch.map(([lightness, c, h]) => [Math.max(0, lightness - 0.005), c, h] as const);
    out = lch.map(([lightness, c, h]) => fitGamut(lightness, c, h));
  }
  return { ends: out, fg: white };
};

const tokensOf = (
  nav: { ends: string[]; fg: string },
  sel: string,
  onSel: string,
  notify: string,
  onNotify: string,
) => ({
  nav: nav.ends[0],
  nav2: nav.ends[nav.ends.length - 1],
  navFg: nav.fg,
  sel,
  onSel,
  notify,
  onNotify,
  //? The rail ring sits on the nav; under 3:1 (석류 light's raspberry on maroon) it switches to the nav text colour.
  railRing: worstContrast(sel, nav.ends) >= 3 ? sel : nav.fg,
  //? A notify dot under 2:1 against the nav (감귤 1.03, 석양 1.05) takes a ring in the nav text colour.
  notifyRing: worstContrast(notify, nav.ends) >= 2 ? nav.ends[0] : nav.fg,
});

const variableNameOf: { [key in keyof AppearanceTokens]: string } = {
  nav: "--nav",
  nav2: "--nav2",
  navFg: "--nav-fg",
  sel: "--sel",
  onSel: "--on-sel",
  notify: "--notify",
  onNotify: "--on-notify",
  presence: "--presence",
  railRing: "--rail-ring",
  notifyRing: "--notify-ring",
};
export const appearanceVariableNames = Object.values(variableNameOf).flatMap((name) => [`${name}-l`, `${name}-d`]);

//* One app's themes: the shared list behind the app's own first theme, read against the app's own dark page.
export const appearanceThemesOf = (look: AppearanceLook) => {
  const { base } = look;
  const preset = (
    key: string,
    ko: string,
    en: string,
    group: AppearanceGroup,
    nav: string,
    nav2: string | null,
    selected: string,
    extra: Partial<Pick<AppearancePreset, "presence" | "notification" | "assist">> = {},
  ): AppearancePreset => ({
    key,
    ko,
    en,
    group,
    nav,
    nav2,
    selected,
    presence: look.presence,
    notification: look.notification,
    assist: null,
    ...extra,
  });

  const appearancePresets: readonly AppearancePreset[] = [
    preset(base.key, base.ko, base.en, "signature", base.nav, null, base.selected),
    preset("noeul", "노을", "Dusk", "signature", "#f8f7fa", null, "#c2206a"),
    preset("seokryu", "석류", "Pomegranate", "signature", "#5e0b1e", null, "#c81e3a"),
    preset("omija", "오미자", "Omija", "signature", "#9e1b4f", null, "#b3155c"),
    preset("bokbunja", "복분자", "Bokbunja", "signature", "#3d0f2a", null, "#a3195b"),
    preset("jadu", "자두", "Plum", "signature", "#35193b", null, "#9c2a7d"),
    preset("lavender", "라벤더", "Lavender", "signature", "#eee6fa", null, "#a0307f"),
    preset("jeonyeoknol", "저녁놀", "Afterglow", "signature", "#b4235e", "#4c1d95", "#c2206a"),
    preset("meok", "먹", "Ink", "solid", "#18171b", null, "#18171b"),
    preset("gureum", "구름", "Cloud", "solid", "#e9e8ec", null, "#4b4a55"),
    preset("jjokbit", "쪽빛", "Indigo", "solid", "#1c2566", null, "#3646b8"),
    preset("cheongja", "청자", "Celadon", "solid", "#2c6a60", null, "#1f7a68"),
    preset("sol", "솔", "Pine", "solid", "#1d4733", null, "#23784a"),
    preset("gamgyul", "감귤", "Tangerine", "solid", "#c24a12", null, "#b9420c"),
    preset("yuchae", "유채", "Canola", "solid", "#f6dc5c", null, "#7a5c00"),
    preset("haneul", "하늘", "Sky", "solid", "#d9eafb", null, "#1e66b5"),
    preset("saebyeok", "새벽", "Dawn", "gradient", "#fbd5e3", "#dccdf7", "#b0306e"),
    preset("badayuri", "바다유리", "Sea Glass", "gradient", "#bdf0ea", "#dcc1fb", "#0f766e"),
    preset("seogyang", "석양", "Sunset", "gradient", "#c4441c", "#8f1650", "#c2206a"),
    preset("aurora", "오로라", "Aurora", "gradient", "#0f7a74", "#5b2bc2", "#0f766e"),
    preset("contrast", "고대비", look.contrastName, "assist", "#000000", null, "#000000", { assist: "contrast" }),
    preset("protan", "적록 색약", "Protan", "assist", "#0b3954", null, "#0072b2", {
      notification: "#d55e00",
      presence: "#009e73",
      assist: "protan",
    }),
    preset("tritan", "청황 색약", "Tritan", "assist", "#0b3b3c", null, "#c8102e", {
      notification: "#e4002b",
      presence: "#00a39a",
      assist: "tritan",
    }),
  ];
  const appearancePresetKeys = appearancePresets.map((item) => item.key);
  const defaultAppearance = `v1.system.${base.key}`;
  const presetOf = (key: string | null | undefined) => {
    const known = key && key === base.formerKey ? base.key : key;
    return appearancePresets.find((item) => item.key === known) ?? null;
  };
  const appearancePresetOf = (choice: AppearanceChoice) => presetOf(choice.preset);
  const parseAppearance = (raw: string | null | undefined): AppearanceChoice | null => {
    if (!raw || raw.length > 64) return null;
    const [version, mode, ...rest] = raw.split(".");
    if (version !== "v1" || !isMode(mode)) return null;
    if (rest.length === 1) {
      const found = presetOf(rest[0]);
      return found ? { mode, preset: found.key, palette: paletteOf(found) } : null;
    }
    const [kind, nav, nav2, selected, presence, notification] = rest;
    if (rest.length !== 6 || kind !== "c") return null;
    if (![nav, selected, presence, notification].every((hex) => hexPattern.test(hex))) return null;
    if (nav2 !== "-" && !hexPattern.test(nav2)) return null;
    return {
      mode,
      preset: null,
      palette: {
        nav: `#${nav}`,
        nav2: nav2 === "-" ? null : `#${nav2}`,
        selected: `#${selected}`,
        presence: `#${presence}`,
        notification: `#${notification}`,
      },
    };
  };

  const appearanceChoiceOf = (raw: string | null | undefined): AppearanceChoice =>
    parseAppearance(raw) ?? { mode: "system", preset: base.key, palette: paletteOf(appearancePresets[0]) };
  const readAppearance = (raw: string | null | undefined) => {
    const choice = parseAppearance(raw);
    return choice ? serializeAppearance(choice) : null;
  };

  const changeAppearance = (raw: string, change: { mode?: AppearanceMode | null; preset?: string | null }) => {
    const current = appearanceChoiceOf(raw);
    const chosen = presetOf(change.preset);
    return serializeAppearance({
      mode: change.mode ?? current.mode,
      preset: chosen ? chosen.key : current.preset,
      palette: chosen ? paletteOf(chosen) : current.palette,
    });
  };

  const darkNavOf = (hex: string) => {
    const [lightness, c, h] = oklchOf(hex);
    return c < 0.02 ? look.darkNeutralNav : fitGamut(Math.min(lightness, 0.27), Math.min(c, 0.09), h);
  };
  const resolveAppearance = (palette: AppearancePalette, assist: AppearanceAssist | null = null) => {
    const ends = palette.nav2 ? [palette.nav, palette.nav2] : [palette.nav];
    const isContrast = assist === "contrast";
    const lightNav = navTextOf(isContrast ? [palette.nav] : ends);
    const darkNav = navTextOf(isContrast ? [palette.nav] : ends.map(darkNavOf));
    const lightSel = isContrast ? palette.selected : towardContrast(palette.selected, white, 4.5, "down");
    const darkSel = isContrast
      ? white
      : oklchOf(palette.selected)[1] < 0.02
        ? look.darkNeutralSelected
        : towardContrast(palette.selected, look.darkBackground, 5.5, "up");
    const lightNotify = towardContrast(palette.notification, white, 4.5, "down");
    const darkNotify = towardContrast(palette.notification, look.darkBackground, 5.5, "up");
    const [pl, pc, ph] = oklchOf(palette.presence);
    const light: AppearanceTokens = {
      ...tokensOf(lightNav, lightSel, onColor(lightSel), lightNotify, white),
      presence: palette.presence,
    };
    const dark: AppearanceTokens = {
      ...tokensOf(darkNav, darkSel, look.darkBackground, darkNotify, look.darkBackground),
      presence: pl < 0.68 ? fitGamut(0.68, pc, ph) : palette.presence,
    };
    return {
      light,
      dark,
      assist,
      ratio: {
        navText: { light: worstContrast(light.navFg, lightNav.ends), dark: worstContrast(dark.navFg, darkNav.ends) },
        sel: { light: contrastRatio(lightSel, white), dark: contrastRatio(darkSel, look.darkBackground) },
        notify: { light: contrastRatio(lightNotify, white), dark: contrastRatio(darkNotify, look.darkBackground) },
      },
    } satisfies ResolvedAppearance;
  };

  const resolvedAppearanceOf = (choice: AppearanceChoice): ResolvedAppearance => {
    const resolved = resolveAppearance(choice.palette, presetOf(choice.preset)?.assist);
    if (choice.preset !== base.key || !base.darkNav) return resolved;
    return { ...resolved, dark: { ...resolved.dark, nav: base.darkNav, nav2: base.darkNav } };
  };
  const appearanceVariables = (choice: AppearanceChoice) => {
    const { light, dark } = resolvedAppearanceOf(choice);
    return (Object.keys(variableNameOf) as (keyof AppearanceTokens)[]).flatMap((key) => [
      [`${variableNameOf[key]}-l`, light[key]] as const,
      [`${variableNameOf[key]}-d`, dark[key]] as const,
    ]);
  };

  const isAppearanceAssisted = (raw: string | null | undefined) => {
    const choice = parseAppearance(raw);
    return !!(choice && presetOf(choice.preset)?.assist);
  };

  //? Every value reaching this string is a fixed table entry or a hex the math rebuilt, never the raw cookie text.
  const appearanceCss = (choice: AppearanceChoice | null) => {
    if (!choice || choice.preset === base.key) return "";
    const root = `:root{${appearanceVariables(choice)
      .map(([name, value]) => `${name}:${value}`)
      .join(";")}}`;
    const assist = presetOf(choice.preset)?.assist;
    if (!assist) return root;
    const block = (tokens: Record<string, string>) =>
      Object.entries(tokens)
        .map(([name, value]) => `--${name}:${value}`)
        .join(";");
    return `${root}:root,[data-theme=light]{${block(assistTokens[assist].light)}}[data-theme=dark]{${block(assistTokens[assist].dark)}}`;
  };

  //? 60% of draws land in the signature band (h 300–360 and 0–30); the nav is deep (L 0.30) or pale (L 0.95).
  const suggestAppearancePalette = (random: () => number = Math.random): AppearancePalette => {
    const hue = random() < 0.6 ? (300 + random() * 90) % 360 : random() * 360;
    const isDeep = random() < 0.5;
    return {
      nav: fitGamut(isDeep ? 0.3 : 0.95, isDeep ? 0.09 : 0.035, hue),
      nav2: null,
      selected: fitGamut(0.52, 0.19, hue),
      presence: look.presence,
      notification: look.notification,
    };
  };

  return {
    appearancePresets,
    appearancePresetKeys,
    appearancePresetOf,
    defaultAppearance,
    parseAppearance,
    appearanceChoiceOf,
    readAppearance,
    changeAppearance,
    resolveAppearance,
    resolvedAppearanceOf,
    appearanceVariables,
    isAppearanceAssisted,
    appearanceCss,
    suggestAppearancePalette,
  };
};
