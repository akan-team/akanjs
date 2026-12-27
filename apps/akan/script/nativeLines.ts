import {
  nativeImportOf,
  nativePlatforms,
  nativeSetupNoteOf,
  nativeSetupOf,
  nativeStatesOf,
} from "../common/nativeFeature";
import type { NativeState } from "../common/nativeLimit";
import { nativeSupport } from "../common/nativeSupport";
import internal from "./docsNativeInternal.json";

const stateWords: Record<NativeState, string> = { full: "Works on", partly: "Partly on", none: "Not on" };

export class NativeLines {
  static platforms(id: string): string {
    const states = nativeStatesOf(id);
    return (["full", "partly", "none"] as const)
      .map((state) => {
        const names = states
          .filter((entry) => entry.state === state)
          .map(({ platform, reason }) => {
            const name = nativePlatforms.find(({ key }) => key === platform)?.en ?? platform;
            return reason ? `${name} (${reason.en})` : name;
          });
        return names.length ? `${stateWords[state]} ${names.join(", ")}.` : "";
      })
      .filter(Boolean)
      .join(" ");
  }

  static card(id: string, from: string | null): string[] {
    const setup = nativeSetupOf(id);
    const imported = from ?? nativeImportOf(id);
    const { name = id, events = {} } = nativeSupport[id] ?? {};
    const heard = Object.keys(events).filter((event) => !(`${id}.${event}` in internal));
    return [
      ...(imported ? [`Import: \`${imported}\``] : []),
      setup ? `\`akan.config.ts\`: \`${setup}\`` : `\`akan.config.ts\`: ${nativeSetupNoteOf(id).en}`,
      NativeLines.platforms(id),
      ...(heard.length
        ? [`Events, through \`${name}.listen\`: ${heard.map((event) => `\`${event}\``).join(", ")}.`]
        : []),
    ];
  }

  static overview(ids: string[]): string[] {
    return ids.map((id) => `- \`akanjs/client/native/${id}\`: ${NativeLines.platforms(id)}`);
  }

  static searchText(id: string): string {
    const support = nativeSupport[id];
    if (!support) return "";
    return [id, support.name, ...Object.keys(support.methods), ...Object.keys(support.events)].join(" ");
  }
}
