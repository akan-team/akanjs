import { describe, expect, test } from "bun:test";
import { explainAkanCommand } from "./akanCommandExplanations";

describe("explainAkanCommand", () => {
  test("explains core agent-facing commands", () => {
    expect(explainAkanCommand("mcp")).toContain("permission mode");
    expect(explainAkanCommand("create-module")).toContain("scaffolds a database-backed domain module");
    expect(explainAkanCommand("mcp-install")).toContain("installs the Akan MCP server config");
    expect(explainAkanCommand("typecheck")).toContain("typechecks an app or a library");
    expect(explainAkanCommand("sync")).toContain("refreshes generated Akan files");
    expect(explainAkanCommand("workflow plan")).toContain("returns a read-only plan");
    expect(explainAkanCommand("workflow validate")).toContain("stores a structured run report");
    expect(explainAkanCommand("repair generated")).toContain("refreshes generated Akan files");
    expect(explainAkanCommand("create-ui")).toContain("returns a primitive write report");
    expect(explainAkanCommand("add-field")).toContain("updates source constant/dictionary files");
    expect(explainAkanCommand("add-enum-field")).toContain("without editing generated files");
  });

  test("names the target of a create command the way the command takes it", () => {
    for (const command of ["create-module", "create-scalar", "create-service"])
      expect(explainAkanCommand(command)).toContain(`akan ${command} <name> <app-or-lib>`);
    for (const command of ["create-view", "create-unit", "create-template"])
      expect(explainAkanCommand(command)).toContain(`akan ${command} <app-or-lib>:<module>`);
  });

  test("points an unknown command at akan --help", () => {
    expect(explainAkanCommand("nope")).toContain("Run `akan --help`");
  });
});
