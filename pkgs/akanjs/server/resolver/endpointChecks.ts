import { AkanError } from "akanjs/base";
import { DictionaryRegistry } from "akanjs/dictionary";
import { EndpointErrorContract } from "../../signal/endpointErrorContract";
import type { EndpointInfo } from "../../signal/endpointInfo";
import { Machine } from "../../signal/internalArg";
import { SignalDeclarationError } from "../../signal/signalDeclarationError";
import { MachineToken } from "../machine/machineToken";
import { missingHandlerRefusal } from "./missingHandlerRefusal";
import { signalResolverLogger as logger } from "./signalResolverLogger";

type EndpointMeta = { [key: string]: EndpointInfo };

/** What a server says of its endpoints as it starts, and what it refuses to start with. */
export class EndpointChecks {
  static check(endpointMeta: EndpointMeta) {
    EndpointChecks.#checkUnguarded(endpointMeta);
    EndpointChecks.#warnMachineKeyless(endpointMeta);
    EndpointChecks.#warnUndefinedErrors(endpointMeta);
    EndpointChecks.#refuseMissingExec(endpointMeta);
  }

  // Security: an unguarded endpoint is refused at runtime; outside local operation the boot stops, failing the deploy.
  static #checkUnguarded(endpointMeta: EndpointMeta) {
    const unguarded = Object.entries(endpointMeta)
      .filter(([, endpointInfo]) => !endpointInfo.signalOption.guards?.length)
      .map(([key]) => key);
    if (!unguarded.length) return;
    const names = `${unguarded.join(", ")} declare${unguarded.length === 1 ? "s" : ""} no guards`;
    const fix = "Name the guards, or `guards: [Public]` to open one on purpose.";
    if (EndpointChecks.#isLocalOperation()) {
      logger.warn(`${names}, so every call to them is refused. ${fix}`);
      return;
    }
    throw new AkanError("unguardedEndpoint", `${names}, so every call to them would be refused. ${fix}`);
  }

  //? Read from the environment, not `getEnv()`: a test boots signals without the public env `getEnv()` requires.
  static #isLocalOperation() {
    if (process.env.NODE_ENV === "test") return true;
    const environment = process.env.AKAN_PUBLIC_ENV ?? "debug";
    return (process.env.AKAN_PUBLIC_OPERATION_MODE ?? (environment === "local" ? "local" : "cloud")) === "local";
  }

  static #warnMachineKeyless(endpointMeta: EndpointMeta) {
    if (MachineToken.canVerify()) return;
    const machineOnly = Object.entries(endpointMeta)
      .filter(([, endpointInfo]) => endpointInfo.internalArgs.some((arg) => arg.argRef === Machine))
      .map(([key]) => key);
    if (!machineOnly.length) return;
    logger.error(
      `${machineOnly.join(", ")} take${machineOnly.length === 1 ? "s" : ""} .with(Machine), and this server has neither AKAN_MACHINE_PUBLIC_KEY nor AKAN_MACHINE_PRIVATE_KEY to verify a machine token: every machine call to ${machineOnly.length === 1 ? "it" : "them"} is refused.`,
    );
  }

  // A declared key no dictionary defines is published to OpenAPI and MCP as an error nobody can translate. Skipped when
  // no dictionary is registered at all, as in a test that boots signals alone.
  static #warnUndefinedErrors(endpointMeta: EndpointMeta) {
    const declared = Object.entries(endpointMeta).flatMap(([key, endpointInfo]) =>
      EndpointErrorContract.keysOf(endpointInfo.signalOption.errors).map((errorKey) => `${key} → ${errorKey}`),
    );
    if (!declared.length || !DictionaryRegistry.getLanguages().length) return;
    const undefinedKeys = declared.filter((entry) => !DictionaryRegistry.hasKey(entry.split(" → ")[1] ?? ""));
    if (!undefinedKeys.length) return;
    logger.warn(
      `${undefinedKeys.join(", ")}: declared in \`errors\`, defined in no dictionary's \`.error({})\`. Add the key, or drop it from the declaration.`,
    );
  }

  static #refuseMissingExec(endpointMeta: EndpointMeta) {
    const refusal = missingHandlerRefusal(endpointMeta);
    if (refusal) throw new SignalDeclarationError("missingHandler", refusal);
  }
}
