import { describe, expect, test } from "bun:test";
import { workflowSpecs } from "./index";

describe("workflow specs", () => {
  test("each workflow names its steps once", () => {
    const repeated = workflowSpecs.flatMap((spec) =>
      spec.steps.map((step) => step.id).filter((id, idx, ids) => ids.indexOf(id) !== idx),
    );
    expect(repeated).toEqual([]);
  });

  test("the steps that write or review carry their own run", () => {
    const running = Object.fromEntries(
      workflowSpecs.map((spec) => [spec.name, spec.steps.filter((step) => step.run).map((step) => step.id)]),
    );
    expect(running).toEqual({
      "create-module": ["create-module"],
      "create-scalar": ["create-scalar"],
      "create-ui": ["create-ui"],
      "create-interaction": ["create-interaction"],
      "add-field": ["update-constant", "update-ui-surfaces"],
      "add-enum-field": ["update-constant"],
      "add-mutation": ["update-document", "connect-action-ui"],
      "add-slice": ["update-service-query", "connect-view-surfaces"],
      "rename-key": ["rename-key"],
    });
  });
});
