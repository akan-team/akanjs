import type { LintConfig, LintLevel, LintOverride } from "./lintConfig";

const unique = (values: string[]) => [...new Set(values)];

//? `bun lint` applies top-level rules before every override, so a later layer's rules go in as an override on every file.
const layerOverrides = ({ rules, overrides = [] }: LintConfig): LintOverride[] => [
  ...(rules ? [{ files: ["**/*"], rules }] : []),
  ...overrides,
];

//? `extends` would drop the `ignorePatterns` of what it extends, so the layers are merged into one config here.
export const composeLintConfig = (base: LintConfig, ...layers: LintConfig[]): LintConfig => {
  const configs = [base, ...layers];
  const settings: LintConfig = Object.assign({}, ...configs);
  const categories: Record<string, LintLevel> = Object.assign({}, ...configs.map((config) => config.categories));
  return {
    ...settings,
    plugins: unique(configs.flatMap((config) => config.plugins ?? [])),
    jsPlugins: unique(configs.flatMap((config) => config.jsPlugins ?? [])),
    categories,
    ignorePatterns: unique(configs.flatMap((config) => config.ignorePatterns ?? [])),
    rules: base.rules ?? {},
    overrides: [...(base.overrides ?? []), ...layers.flatMap(layerOverrides)],
  };
};
