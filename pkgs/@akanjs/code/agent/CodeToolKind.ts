/** Built-in and Akan tools that directly modify files on disk. */
export const FILE_WRITE_TOOLS = new Set(["write", "edit", "hashline_edit"]);

/** Tools that execute arbitrary shell commands. */
export const COMMAND_TOOLS = new Set(["bash"]);

/**
 * Tools known to be strictly read-only (no filesystem writes, no shell execution, no sub-agent writes, no external
 * side effects). Anything outside this set is treated as mutating in read-only modes such as Plan Mode.
 */
export const READ_ONLY_TOOLS = new Set([
  "read",
  "ls",
  "grep",
  "find",
  "web_fetch",
  "web_search",
  "session_search",
  "session_read",
  "ask_user",
  "mail_peers",
  "task_list",
  "enter_plan_mode",
  "exit_plan_mode",
  "inspect_akan_context",
  "get_guideline",
  "list_workflows",
  "explain_workflow",
  "plan_workflow",
  "akan_verify",
  "run_validation",
  "mcp_list_resources",
  "mcp_read_resource",
  "mcp_list_prompts",
  "mcp_get_prompt",
]);

export const isMutatingTool = (toolName: string): boolean => !READ_ONLY_TOOLS.has(toolName);
