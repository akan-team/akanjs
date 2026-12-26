export const FILE_WRITE_TOOLS = new Set(["write", "edit", "hashline_edit"]);

export const COMMAND_TOOLS = new Set(["bash"]);

//? They write files and run akan's sync, lint or verify, loading workspace code the model may have written, in this
//? process or an `akan` child of it that no OS sandbox wraps, so they are asked about like bash.
export const AKAN_COMMAND_TOOLS = new Set(["apply_workflow", "run_validation", "repair_generated", "repair_imports"]);

// `akan_verify`, `run_validation` and `plan_workflow` can write files or run build/fix steps and are absent on purpose.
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
  "get_workspace_summary",
  "list_apps",
  "list_modules",
  "get_module_context",
  "get_graph",
  "explain_command",
  "doctor_workspace",
  "get_validation_contract",
  "mcp_list_resources",
  "mcp_read_resource",
  "mcp_list_prompts",
  "mcp_get_prompt",
]);

export const isMutatingTool = (toolName: string): boolean => !READ_ONLY_TOOLS.has(toolName);

//? They last as long as a sub-agent works, whose own calls say what it changed.
const subagentTools = new Set(["task", "task_message", "task_stop", "tell_main"]);

export const isCommandTool = (toolName: string): boolean =>
  isMutatingTool(toolName) && !FILE_WRITE_TOOLS.has(toolName) && !subagentTools.has(toolName);
