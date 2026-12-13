import type { AppInfo, LibInfo } from "akanjs";

const capitalize = (str: string) => str.charAt(0).toUpperCase() + str.slice(1);

//? As a macro module this is evaluated once per bundler thread, so `getSerializedSignalOf` only picks from what it built.
export default function getContent(scanInfo: AppInfo | LibInfo | null, dict: { [key: string]: string } = {}) {
  if (!scanInfo) return null;
  const databaseModules = [...scanInfo.database.entries()]
    .filter(([_, files]) => files.has("signal"))
    .map(([module]) => module);
  const serviceModules = [...scanInfo.service.entries()]
    .filter(([_, files]) => files.has("signal"))
    .map(([module]) => module);
  const unsignaledServiceModules = [...scanInfo.service.entries()]
    .filter(([_, files]) => files.has("service") && !files.has("signal"))
    .map(([module]) => module);
  const libs = scanInfo.getLibs();

  const signalNames = [
    ...(libs.length === 0 ? ["base"] : libs),
    ...databaseModules,
    ...serviceModules,
    ...unsignaledServiceModules,
  ];
  const serverSignalClass = (module: string) =>
    `export class ${capitalize(module)} extends serverSignal(${module}Sig.${capitalize(module)}Endpoint, ${module}Sig.${capitalize(module)}Internal) {}`;
  const emptySignalOf = (module: string) => {
    const Module = capitalize(module);
    return `class ${Module}Internal extends internal(srv.${module}, () => ({})) {}
class ${Module}Endpoint extends endpoint(srv.${module}, () => ({})) {}
export class ${Module} extends serverSignal(${Module}Endpoint, ${Module}Internal) {}
export const ${module} = SignalRegistry.registerService("${module}" as const, ${Module}Internal, ${Module}Endpoint, ${Module}, "${scanInfo.name}");`;
  };

  return `
import { FetchClient, type FetchClientType } from "akanjs/fetch";
import { ${unsignaledServiceModules.length ? "endpoint, internal, " : ""}SignalRegistry, serverSignal, fetch as ${libs.length === 0 ? "base" : "baseFetch"} } from "akanjs/signal";
${unsignaledServiceModules.length ? `import * as srv from "./srv";` : ""}
${libs.map((lib) => `import { fetch as ${lib} } from "@libs/${lib}/lib/sig";`).join("\n")}

${databaseModules.map((module) => `import * as ${module}Sig from "./${module}/${module}.signal";`).join("\n")}
${serviceModules.map((module) => `import * as ${module}Sig from "./_${module}/${module}.signal";`).join("\n")}

${databaseModules.map((module) => `export * from "./${module}/${module}.signal";`).join("\n")}
${serviceModules.map((module) => `export * from "./_${module}/${module}.signal";`).join("\n")}

${databaseModules.map(serverSignalClass).join("\n")}
${serviceModules.map(serverSignalClass).join("\n")}

${databaseModules.map((module) => `export const ${module} = SignalRegistry.registerDatabase("${module}" as const, ${module}Sig.${capitalize(module)}Internal, ${module}Sig.${capitalize(module)}Endpoint, ${module}Sig.${capitalize(module)}Slice, ${capitalize(module)}, "${scanInfo.name}");`).join("\n")}
${serviceModules.map((module) => `export const ${module} = SignalRegistry.registerService("${module}" as const, ${module}Sig.${capitalize(module)}Internal, ${module}Sig.${capitalize(module)}Endpoint, ${capitalize(module)}, "${scanInfo.name}");`).join("\n")}
${unsignaledServiceModules.map(emptySignalOf).join("\n")}

export const fetchSignals = [${signalNames.join(", ")}] as const;
export type Fetch = FetchClientType<typeof fetchSignals>;
export const fetch = FetchClient.from(...fetchSignals) as unknown as Fetch;

export const getSerializedSignal = () => fetch.ownSerializedSignal

export const getSerializedSignalOf = (name: string): Fetch["ownSerializedSignal"] => {
  const serializedSignal = fetch.ownSerializedSignal;
  const refNames = name === "base" ? Object.keys(${libs.length === 0 ? "base" : "baseFetch"}.ownSerializedSignal) : [name];
  return Object.fromEntries(refNames.filter((refName) => refName in serializedSignal).map((refName) => [refName, serializedSignal[refName]]));
};
`;
}
