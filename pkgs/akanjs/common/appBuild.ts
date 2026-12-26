/** The build of an installed app. Nothing in it names a device, an install or a person. */
export interface AppBuild {
  platform: "ios" | "android" | "macos" | "windows" | "linux";
  /** `native.version` and `native.buildNum` of the page the app runs, a downloaded update's where it took one. */
  version: string;
  build: number;
}

const buildText = /^(ios|android|macos|windows|linux)-(\d{1,9}(?:\.\d{1,9}){0,2})\+(\d{1,10})$/;
const acceptParam = /;akan-app=([^,;\s]*)/;

//? A parameter of `Accept`, not a header of its own: a server whose proxy answers the CORS preflight from a fixed list
//? of header names would refuse every call of the app. `Accept` asks no permission up to 128 bytes.
export const appBuildContract = {
  socketParam: "akan-app",
  textOf: ({ platform, version, build }: AppBuild): string => `${platform}-${version}+${build}`,
  read: (text: string | null | undefined): AppBuild | null => {
    const [, platform, version, build] = buildText.exec(text ?? "") ?? [];
    return version ? { platform: platform as AppBuild["platform"], version, build: Number(build) } : null;
  },
  acceptOf: (accept: string, app: string | null): string => {
    const plain = accept.replace(acceptParam, "");
    return app && plain.startsWith("application/json") ? `application/json;akan-app=${app}${plain.slice(16)}` : plain;
  },
  readAccept: (accept: string | null | undefined): AppBuild | null =>
    appBuildContract.read(acceptParam.exec(accept ?? "")?.[1]),
} as const;
