export const testFiles = ["**/*.test.ts", "**/*.test.tsx", "**/*.spec.ts", "**/*.spec.tsx"];

export const componentTestFiles = ["**/*.test.tsx", "**/*.spec.tsx"];

export const generatedFiles = [
  "{apps,libs}/*/lib/{cnst,dict,db,srv,st,sig,usePage,useClient,useServer}.ts",
  "{apps,libs}/*/{client,server}.ts",
  "libs/*/index.ts",
  "{apps,libs}/*/lib/*/index.tsx",
  "{apps,libs}/*/lib/__lib/**",
  "{apps,libs}/*/lib/__client/**",
];

export const unlintedFiles = [
  //? `bun lint` skips `node_modules` only where a `.gitignore` names it.
  "**/node_modules/**",
  //? Output and scratch at the roots alone: deeper, a module or a page may have one of these names.
  "{dist,dump,local}/**",
  "{apps,libs,pkgs}/*/{dist,dump,local}/**",
  "pkgs/@*/*/{dist,dump,local}/**",
  "**/.akan/**",
  "**/.claude/**",
  "**/ios/DerivedData/**",
  "infra/master/createRecords.ts",
  "pkgs/contract/env.ts",
  "**/*.{js,mjs,cjs,jsx}",
];
