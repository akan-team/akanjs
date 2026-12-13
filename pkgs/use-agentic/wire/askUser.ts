import type { PublishedTool } from "./types";

export const askUserTool: PublishedTool = {
  name: "askUser",
  description:
    "Ask the user to decide something that is theirs to decide — an ambiguous request, a missing value, a choice between paths. Use it instead of guessing. Pass `choices` to offer options, or omit them for a free-text answer; the user may answer off-list either way. Returns what they chose or wrote, and errors if they dismiss it.",
  parameters: {
    type: "object",
    properties: {
      question: { type: "string", description: "What to ask, in one sentence." },
      choices: { type: "array", items: { type: "string" }, description: "The options to offer, as short labels." },
      multiple: { type: "boolean", description: "Let the user pick several choices. Ignored without choices." },
    },
    required: ["question"],
    additionalProperties: false,
  },
  needsConfirm: false,
};
