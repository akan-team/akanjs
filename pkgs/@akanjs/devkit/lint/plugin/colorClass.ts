const palettes =
  "slate|gray|zinc|neutral|stone|mauve|olive|mist|taupe|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";

const utilities = [
  "bg|text|fill|stroke|divide|outline|decoration|placeholder|caret|accent|from|via|to|ring-offset",
  "border(?:-(?:[belrstxy]|b[es]))?",
  "(?:inset-)?ring",
  "(?:(?:inset|drop|text)-)?shadow",
  "mask-(?:[blrtxy]|conic|linear|radial)-(?:from|to)",
  "scrollbar-(?:thumb|track)",
].join("|");

export const colorClass = (color: string) =>
  new RegExp(String.raw`(?:^|[\s"'\`{([:!])(?:${utilities})-(?:${color})(?:[\s"'\`})\]:/!,]|$)`);

// Bare `bg-neutral` is a semantic token; the numeric suffix is what marks a raw palette class.
export const rawPaletteClass = colorClass(String.raw`(?:${palettes})-\d{2,3}`);
