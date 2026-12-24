import path from "node:path";
import { __unstable__loadDesignSystem } from "tailwindcss";

export const loadTailwindDesign = async () => {
  const themePath = require.resolve("tailwindcss/index.css");
  const content = await Bun.file(themePath).text();
  const base = path.dirname(themePath);
  return await __unstable__loadDesignSystem('@import "tailwindcss";', {
    base,
    loadStylesheet: async () => ({ path: themePath, base, content }),
  });
};
