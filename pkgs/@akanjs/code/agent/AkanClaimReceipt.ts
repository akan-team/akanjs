import type {
  AgentBeforeSettleEvent,
  BoundaryResult,
  ExtensionAPI,
  InlineExtension,
  ToolResultEvent,
} from "@earendil-works/pi-coding-agent";
import { codeAgentTextOf } from "./codeAgentRepair";
import { FILE_WRITE_TOOLS } from "./CodeToolKind";
import { stringArg } from "./stringArg";

const verifyClaimPattern =
  /\b(?:verify\s+ok|akan\s+verify\s+(?:passed|ok)|all\s+checks?\s+passed|tests?\s+(?:all\s+)?passed|build\s+succeeded)\b/i;

export interface AkanClaimReceiptOptions {
  enabled: boolean;
}

export class AkanClaimReceipt {
  readonly #options: AkanClaimReceiptOptions;
  #dirtySinceVerify: boolean = false;
  #verifiedThisTurn: boolean = false;
  #nudged: boolean = false;
  #lastAssistantText = "";

  constructor(options: AkanClaimReceiptOptions) {
    this.#options = options;
  }

  reset() {
    this.#dirtySinceVerify = false;
    this.#verifiedThisTurn = false;
    this.#nudged = false;
    this.#lastAssistantText = "";
  }

  extension(): InlineExtension | undefined {
    if (!this.#options.enabled) return undefined;
    return {
      name: "akan-claim-receipt",
      factory: (pi: ExtensionAPI) => {
        pi.on("before_agent_start", () => {
          this.reset();
          return undefined;
        });
        pi.on("message_end", (event) => {
          if (event.message.role === "assistant") this.#lastAssistantText = codeAgentTextOf(event.message.content);
          return undefined;
        });
        pi.on("tool_result", (event) => this.#onToolResult(event));
        pi.on("agent_before_settle", (event) => this.#beforeSettle(event));
      },
    };
  }

  #onToolResult(event: ToolResultEvent) {
    if (event.isError) return undefined;
    if (FILE_WRITE_TOOLS.has(event.toolName)) {
      this.#dirtySinceVerify = true;
      this.#verifiedThisTurn = false;
      return undefined;
    }
    if (event.toolName === "akan_verify" || event.toolName === "run_validation") {
      this.#dirtySinceVerify = false;
      this.#verifiedThisTurn = true;
      return undefined;
    }
    if (event.toolName === "bash") {
      const cmd = stringArg(event.input, "command") ?? "";
      if (/\bakan\s+(?:verify|test)\b|\bbun\s+test\b/.test(cmd)) {
        this.#dirtySinceVerify = false;
        this.#verifiedThisTurn = true;
      }
    }
    return undefined;
  }

  #beforeSettle(_event: AgentBeforeSettleEvent): BoundaryResult | undefined {
    if (!this.#dirtySinceVerify || this.#verifiedThisTurn || this.#nudged) return undefined;
    if (!verifyClaimPattern.test(this.#lastAssistantText)) return undefined;
    this.#nudged = true;
    return {
      entries: [
        {
          type: "custom_message",
          customType: "akan-claim-receipt",
          content:
            "Claim-receipt check: your reply states that verification/tests passed, but files were edited without running `akan_verify` or tests afterward. Run `akan_verify` (or report honestly that it has not been run yet).",
          display: false,
        },
      ],
      continue: true,
    };
  }
}
