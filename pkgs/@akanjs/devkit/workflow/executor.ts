import ts from "typescript";
import type { Workspace } from "../commandDecorators";
import type { AkanModuleContext } from "../context/akanContext";
import { createWorkflowApplyReport, workflowCommandsForPlan } from "./artifacts";
import { inspectConstantStructure } from "./constantSource";
import { inspectDictionaryStructure } from "./dictionarySource";
import { normalizeFieldType } from "./fieldExpression";
import { insertionIndexForFieldOrder } from "./fieldOrder";
import { buildAkanModuleContextIndex } from "./moduleIndex";
import { moduleComponentName, moduleSourcePaths } from "./modulePaths";
import { workflowBooleanInput, workflowStringInput } from "./stepRun";
import type {
  PrimitiveChangedFile,
  PrimitiveGeneratedFile,
  PrimitiveNextAction,
  WorkflowApplyCommand,
  WorkflowDiagnostic,
  WorkflowPlan,
  WorkflowPostApplyCheck,
  WorkflowPrimitiveOperations,
  WorkflowRecommendation,
  WorkflowStepResult,
} from "./types";

const postApplyDiagnostic = (
  code: string,
  message: string,
  target: string,
  severity: WorkflowDiagnostic["severity"] = "error",
): WorkflowDiagnostic => ({
  severity,
  code,
  message,
  failureScope: "source-change",
  context: { target },
});

const sourceKindForPath = (filePath: string) => {
  if (filePath.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (filePath.endsWith(".ts")) return ts.ScriptKind.TS;
  return null;
};

const checkPathCasing = async (workspace: Workspace, filePath: string) => {
  const segments = filePath.split("/").filter(Boolean);
  let current = ".";
  for (const segment of segments) {
    const entries = await workspace.readdir(current);
    if (entries.includes(segment)) {
      current = current === "." ? segment : `${current}/${segment}`;
      continue;
    }
    const caseInsensitiveMatch = entries.find((entry) => entry.toLowerCase() === segment.toLowerCase());
    return caseInsensitiveMatch
      ? {
          code: "workflow-path-casing-mismatch",
          message: `Reported path segment "${segment}" does not match actual casing "${caseInsensitiveMatch}" in ${filePath}.`,
        }
      : {
          code: "workflow-path-missing",
          message: `Reported path does not exist: ${filePath}.`,
        };
  }
  return null;
};

const checkTypeScriptSyntax = async (workspace: Workspace, filePath: string) => {
  const scriptKind = sourceKindForPath(filePath);
  if (!scriptKind) return null;
  const content = await workspace.readFile(filePath);
  const source = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, scriptKind);
  const diagnostic = ((source as ts.SourceFile & { parseDiagnostics?: readonly ts.DiagnosticWithLocation[] })
    .parseDiagnostics ?? [])[0];
  if (!diagnostic) return null;
  const position = diagnostic.file?.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
  const location = position ? `:${position.line + 1}:${position.character + 1}` : "";
  return {
    code: "workflow-post-apply-syntax-error",
    message: `Generated source has a TypeScript syntax error at ${filePath}${location}: ${ts.flattenDiagnosticMessageText(
      diagnostic.messageText,
      " ",
    )}`,
  };
};

const checkChangedFile = async (workspace: Workspace, file: PrimitiveChangedFile): Promise<WorkflowStepResult> => {
  if (file.action === "remove") return { postApplyChecks: [] };
  const issue = (await checkPathCasing(workspace, file.path)) ?? (await checkTypeScriptSyntax(workspace, file.path));
  if (issue) {
    return {
      diagnostics: [postApplyDiagnostic(issue.code, issue.message, file.path)],
      postApplyChecks: [{ ...issue, target: file.path, status: "failed" }],
    };
  }
  return {
    postApplyChecks: [
      {
        code: "workflow-post-apply-file-valid",
        target: file.path,
        status: "passed",
        message: "Changed file exists with exact casing and parses as source when applicable.",
      },
    ],
  };
};

const checkRecommendationPath = async (
  workspace: Workspace,
  recommendation: WorkflowRecommendation,
): Promise<WorkflowDiagnostic | null> => {
  if (!recommendation.target || recommendation.target.includes("*") || recommendation.target.startsWith("<"))
    return null;
  const pathIssue = await checkPathCasing(workspace, recommendation.target);
  if (!pathIssue) return null;
  return {
    severity: "warning",
    code: "workflow-recommendation-path-unverified",
    message: `${pathIssue.message} Recommendation "${recommendation.code}" should not be treated as an exact file target until the path is corrected.`,
    failureScope: "source-change",
    context: { target: recommendation.target },
  };
};

const sourceChangeError = (diagnostics: readonly WorkflowDiagnostic[]) =>
  diagnostics.some(
    (diagnostic) =>
      diagnostic.severity === "error" &&
      (diagnostic.failureScope === "source-change" ||
        !diagnostic.failureScope ||
        diagnostic.failureScope === "unknown"),
  );

const fieldCount = (fields: readonly string[], fieldName: string) =>
  fields.filter((field) => field === fieldName).length;

const fieldOrderValid = (fields: readonly string[], fieldName: string) => {
  const actualIndex = fields.indexOf(fieldName);
  if (actualIndex < 0 || fields.lastIndexOf(fieldName) !== actualIndex) return false;
  const fieldsWithoutRequested = fields.filter((_, index) => index !== actualIndex);
  return insertionIndexForFieldOrder(fieldsWithoutRequested, fieldName) === actualIndex;
};

const workflowModuleContext = async (workspace: Workspace, plan: WorkflowPlan): Promise<AkanModuleContext | null> => {
  const app = workflowStringInput(plan.inputs.app);
  const moduleName = workflowStringInput(plan.inputs.module);
  if (!app || !moduleName) return null;
  const [apps, libs] = await workspace.getSyss();
  const sysType = apps.includes(app) ? "app" : libs.includes(app) ? "lib" : null;
  if (!sysType) return null;
  const modulePath = `${sysType}s/${app}/lib/${moduleName}`;
  const files = await workspace.readdir(modulePath);
  const abstractPath = `${modulePath}/${moduleName}.abstract.md`;
  return {
    kind: "domain",
    name: moduleName,
    folderName: moduleName,
    sysName: app,
    sysType,
    path: modulePath,
    abstract: {
      path: abstractPath,
      exists: files.includes(`${moduleName}.abstract.md`),
      headings: [],
    },
    files,
  };
};

const checkAddFieldStructure = async (workspace: Workspace, plan: WorkflowPlan): Promise<WorkflowStepResult> => {
  if (plan.workflow !== "add-field" && plan.workflow !== "add-enum-field") return {};
  const app = workflowStringInput(plan.inputs.app);
  const moduleName = workflowStringInput(plan.inputs.module);
  const fieldName = workflowStringInput(plan.inputs.field);
  const typeName = workflowStringInput(plan.inputs.type);
  if (!app || !moduleName || !fieldName || !typeName) return {};

  const moduleContext = await workflowModuleContext(workspace, plan);
  if (!moduleContext) return {};

  const paths = moduleSourcePaths(moduleName);
  const constantPath = `${moduleContext.path}/${paths.constant.replace(`lib/${moduleName}/`, "")}`;
  const dictionaryPath = `${moduleContext.path}/${paths.dictionary.replace(`lib/${moduleName}/`, "")}`;
  const moduleClassName = moduleComponentName(moduleName);
  const inputClassName = `${moduleClassName}Input`;
  const index = await buildAkanModuleContextIndex(workspace, moduleContext, { field: fieldName });
  const diagnostics: WorkflowDiagnostic[] = [];
  const postApplyChecks: WorkflowPostApplyCheck[] = [];

  const constantContent = await workspace.readFile(constantPath);
  const constantStructure = inspectConstantStructure(constantContent, inputClassName, moduleClassName);
  const constantNames = constantStructure.fields.map((field) => field.name);
  const requestedConstantFields = constantStructure.fields.filter((field) => field.name === fieldName);
  const normalizedType = typeName.toLowerCase() === "enum" ? typeName : normalizeFieldType(typeName);
  const constantFailures = [
    !constantStructure.parseValid ? "constant file does not parse" : null,
    !constantStructure.inputObjectFound ? `${inputClassName} via builder object was not found` : null,
    requestedConstantFields.length !== 1
      ? `field "${fieldName}" appears ${requestedConstantFields.length} time(s) in ${inputClassName}`
      : null,
    constantStructure.builderName &&
    requestedConstantFields[0]?.expressionBuilder &&
    requestedConstantFields[0].expressionBuilder !== constantStructure.builderName
      ? `field "${fieldName}" uses builder "${requestedConstantFields[0].expressionBuilder}" instead of "${constantStructure.builderName}"`
      : null,
    !constantStructure.builderName ? `${inputClassName} via builder parameter was not found` : null,
    (normalizedType === "Int" || normalizedType === "Float") && !constantStructure.baseImports.includes(normalizedType)
      ? `missing ${normalizedType} import from "akanjs/base"`
      : null,
    workflowBooleanInput(plan.inputs.includeInLight) === true &&
    fieldCount(constantStructure.lightProjectionFields, fieldName) !== 1
      ? `field "${fieldName}" is not present exactly once in Light${moduleClassName}`
      : null,
    ...index.diagnostics
      .filter((diagnostic) => diagnostic.severity === "error" && diagnostic.context?.paths?.includes(constantPath))
      .map((diagnostic) => diagnostic.message),
  ].filter((failure): failure is string => failure !== null);
  const constantValid = constantFailures.length === 0;
  postApplyChecks.push({
    code: constantValid ? "workflow-post-apply-constant-shape-valid" : "workflow-post-apply-structure-invalid",
    target: constantPath,
    status: constantValid ? "passed" : "failed",
    message: constantValid
      ? `${inputClassName} keeps via structure, builder usage, imports, and requested field presence.`
      : constantFailures.join(" "),
  });
  if (!constantValid) {
    diagnostics.push(
      postApplyDiagnostic("workflow-post-apply-structure-invalid", constantFailures.join(" "), constantPath),
    );
  }

  const dictionaryContent = await workspace.readFile(dictionaryPath);
  const dictionaryStructure = inspectDictionaryStructure(dictionaryContent, moduleClassName);
  const dictionaryFailures = [
    !dictionaryStructure.parseValid ? "dictionary file does not parse" : null,
    !dictionaryStructure.modelObjectFound ? `.model<${moduleClassName}> object was not found` : null,
    fieldCount(dictionaryStructure.fields, fieldName) !== 1
      ? `field "${fieldName}" appears ${fieldCount(dictionaryStructure.fields, fieldName)} time(s) in .model<${moduleClassName}>`
      : null,
    ...index.diagnostics
      .filter((diagnostic) => diagnostic.severity === "error" && diagnostic.context?.paths?.includes(dictionaryPath))
      .map((diagnostic) => diagnostic.message),
  ].filter((failure): failure is string => failure !== null);
  const dictionaryValid = dictionaryFailures.length === 0;
  postApplyChecks.push({
    code: dictionaryValid ? "workflow-post-apply-dictionary-shape-valid" : "workflow-post-apply-structure-invalid",
    target: dictionaryPath,
    status: dictionaryValid ? "passed" : "failed",
    message: dictionaryValid
      ? `.model<${moduleClassName}> keeps the requested field inside the model object.`
      : dictionaryFailures.join(" "),
  });
  if (!dictionaryValid) {
    diagnostics.push(
      postApplyDiagnostic("workflow-post-apply-structure-invalid", dictionaryFailures.join(" "), dictionaryPath),
    );
  }
  //? Adding a field never moves a chain call and an enum goes in before `.error()`, so a broken order was already there.
  if (dictionaryStructure.modelObjectFound && !dictionaryStructure.chainOrderValid)
    diagnostics.push(
      postApplyDiagnostic(
        "workflow-post-apply-chain-order",
        `${dictionaryPath} chains ${dictionaryStructure.chainMethods.join(" -> ")}; the convention is .model(), .slice(), .enum(), .error(), .translate(). The apply did not reorder it.`,
        dictionaryPath,
        "warning",
      ),
    );

  const constantOrderValid = fieldOrderValid(constantNames, fieldName);
  const dictionaryOrderValid = fieldOrderValid(dictionaryStructure.fields, fieldName);
  const orderValid = constantOrderValid && dictionaryOrderValid;
  postApplyChecks.push({
    code: "workflow-post-apply-field-order-valid",
    target: `${constantPath}, ${dictionaryPath}`,
    status: orderValid ? "passed" : "failed",
    message: orderValid
      ? `Field "${fieldName}" follows the shared priority ordering policy.`
      : `Field "${fieldName}" is present but does not match the shared priority ordering policy.`,
  });
  if (!orderValid) {
    diagnostics.push(
      postApplyDiagnostic(
        "workflow-post-apply-field-order-mismatch",
        `Field "${fieldName}" is present but does not match the shared priority ordering policy.`,
        `${constantPath}, ${dictionaryPath}`,
        "warning",
      ),
    );
  }

  return { diagnostics, postApplyChecks };
};

export class WorkflowExecutor {
  constructor(
    private readonly operations: WorkflowPrimitiveOperations,
    private readonly workspace?: Workspace,
  ) {}

  async apply(plan: WorkflowPlan) {
    const changedFiles: PrimitiveChangedFile[] = [];
    const generatedFiles: PrimitiveGeneratedFile[] = [];
    const recommendedValidationCommands: WorkflowApplyCommand[] = [];
    const diagnostics: WorkflowDiagnostic[] = [...plan.diagnostics];
    const postApplyChecks: WorkflowPostApplyCheck[] = [];
    const recommendations = [...plan.recommendations];
    const nextActions: PrimitiveNextAction[] = [];
    const report = () =>
      createWorkflowApplyReport({
        workflow: plan.workflow,
        mode: "apply",
        changedFiles,
        generatedFiles,
        recommendedValidationCommands,
        diagnostics,
        postApplyChecks,
        recommendations,
        nextActions,
        plan,
      });

    if (diagnostics.some((diagnostic) => diagnostic.severity === "error")) return report();

    recommendedValidationCommands.push(...workflowCommandsForPlan(plan));
    nextActions.push(...workflowCommandsForPlan(plan));

    for (const step of plan.steps) {
      const result = await step.run?.(plan, this.operations);
      if (!result) continue;
      changedFiles.push(...(result.changedFiles ?? []));
      generatedFiles.push(...(result.generatedFiles ?? []));
      recommendedValidationCommands.push(...(result.commands ?? []));
      diagnostics.push(...(result.diagnostics ?? []));
      recommendations.push(...(result.recommendations ?? []));
      nextActions.push(...(result.nextActions ?? []));
      if (diagnostics.some((diagnostic) => diagnostic.severity === "error")) break;
    }

    if (this.workspace && !diagnostics.some((diagnostic) => diagnostic.severity === "error")) {
      for (const file of changedFiles) {
        const result = await checkChangedFile(this.workspace, file);
        postApplyChecks.push(...(result.postApplyChecks ?? []));
        diagnostics.push(...(result.diagnostics ?? []));
      }
      if (!sourceChangeError(diagnostics)) {
        const result = await checkAddFieldStructure(this.workspace, plan);
        postApplyChecks.push(...(result.postApplyChecks ?? []));
        diagnostics.push(...(result.diagnostics ?? []));
      }
      const recommendationDiagnostics = await Promise.all(
        recommendations.map((recommendation) => checkRecommendationPath(this.workspace as Workspace, recommendation)),
      );
      diagnostics.push(
        ...recommendationDiagnostics.filter((diagnostic): diagnostic is WorkflowDiagnostic => !!diagnostic),
      );
    }

    return report();
  }
}
