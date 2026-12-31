import { script, type Sys, type Workspace } from "@akanjs/devkit/command";
import { ModuleExecutor } from "@akanjs/devkit/executors";
import {
  type AddEnumFieldInput,
  type AddFieldInput,
  addFieldUiPolicyForType,
  type AddMutationInput,
  type AddSliceInput,
  coerceFieldDefault,
  compactDiagnostics,
  type CreateInteractionInput,
  createPrimitiveWriteReport,
  ensureBaseImport,
  ensureConstantTypeImport,
  ensureEnumImport,
  ensureNamedImport,
  type FactoryParamPlan,
  fieldExpression,
  fieldNameProblem,
  FilterSource,
  generatedFilePathsForTarget,
  generatedFilesForSync,
  hasClassMethod,
  hasConstantInputField,
  hasDictionaryModelField,
  hasSignalFactoryEntry,
  hasSourceParseErrors,
  insertClassMethod,
  insertDictionaryEnum,
  insertDictionaryModelField,
  insertDictionarySliceEntry,
  insertEnumClass,
  insertIntoObject,
  insertLightProjectionField,
  insertSignalFactoryEntry,
  insertTemplateField,
  inspectConstantStructure,
  InteractionScaffold,
  KeyRename,
  moduleComponentName,
  moduleMissing,
  moduleSourcePaths,
  MutationScaffold,
  nextActionsForTarget,
  normalizeFieldType,
  parseValues,
  plainNameProblem,
  type PrimitiveChangedFile,
  type PrimitiveTargetInput,
  type RenameKeyInput,
  resolveUiTarget,
  resolveWorkflowSys,
  type ScaffoldFile,
  sourceFile,
  uiFileExists,
  type UiSurface,
  validationCommandsForTarget,
  viaBuilderParameterName,
  withFieldTypeImport,
  type WorkflowDiagnostic,
  workflowStatus,
} from "@akanjs/devkit/workflow";
import { CodegenLock } from "@akanjs/devkit/workspace/codegenLock";
import { capitalize, lowerlize } from "akanjs/common";
import { ModuleScript } from "../module/module.script";

interface TemplateFieldEditInput {
  moduleName: string;
  field: string;
  type: string;
  moduleClassName: string;
  templatePath: string;
  isEnum: boolean;
}

export class PrimitiveScript extends script("primitive", [ModuleScript]) {
  async createUi(workspace: Workspace, input: PrimitiveTargetInput & { surface: UiSurface }) {
    const sys = await resolveWorkflowSys(workspace, input.app);
    const moduleProblem = PrimitiveScript.#moduleProblem(input.module);
    if (!sys || !input.module || moduleProblem)
      return PrimitiveScript.#refuse(
        "create-ui",
        compactDiagnostics([!sys && PrimitiveScript.#targetMissing(), moduleProblem]),
      );
    const target = await resolveUiTarget(sys, input.module, input.surface);
    const refused = target.diagnostic ?? (await uiFileExists(sys, target.module ?? input.module, input.surface));
    if (refused) return PrimitiveScript.#refuse("create-ui", [refused]);
    const mod = ModuleExecutor.from(sys, target.module ?? input.module);
    return await this.moduleScript.createUi(mod, input.surface);
  }

  async addField(workspace: Workspace, input: AddFieldInput, { dryRun = false }: { dryRun?: boolean } = {}) {
    return await this.addFieldToSources(workspace, input, { enumValues: null, dryRun });
  }

  async addEnumField(workspace: Workspace, input: AddEnumFieldInput, { dryRun = false }: { dryRun?: boolean } = {}) {
    const values = parseValues(input.values);
    return await this.addFieldToSources(
      workspace,
      { ...input, type: `${capitalize(input.field ?? "")}` },
      { enumValues: values, dryRun },
    );
  }

  async addFieldToSources(
    workspace: Workspace,
    input: AddFieldInput,
    { enumValues, dryRun = false }: { enumValues: string[] | null; dryRun?: boolean },
  ) {
    const command = enumValues ? "add-enum-field" : "add-field";
    const sys = await resolveWorkflowSys(workspace, input.app);
    const diagnostics = PrimitiveScript.#fieldInputDiagnostics(sys, input, enumValues);
    const { module, field, type } = input;
    if (!sys || !module || !field || !type || workflowStatus(diagnostics) === "failed")
      return PrimitiveScript.#refuse(command, diagnostics);
    const named = { ...input, module, field, type };
    const edit = async () =>
      await PrimitiveScript.#editFieldSources(workspace, sys, named, { command, diagnostics, enumValues, dryRun });
    return dryRun ? await edit() : await PrimitiveScript.#inTurn(workspace, command, edit);
  }

  static async #editFieldSources(
    workspace: Workspace,
    sys: Sys,
    input: AddFieldInput & { module: string; field: string; type: string },
    {
      command,
      diagnostics,
      enumValues,
      dryRun,
    }: { command: string; diagnostics: WorkflowDiagnostic[]; enumValues: string[] | null; dryRun: boolean },
  ) {
    const normalizedType = normalizeFieldType(input.type);
    const moduleClassName = moduleComponentName(input.module);
    const inputClassName = `${moduleClassName}Input`;
    const paths = moduleSourcePaths(input.module);
    const constantPath = paths.constant;
    const dictionaryPath = paths.dictionary;
    const templatePath = paths.template;
    const changedFiles: PrimitiveChangedFile[] = [];
    const [hasConstant, hasDictionary] = await Promise.all([sys.exists(constantPath), sys.exists(dictionaryPath)]);
    const missing = hasConstant ? null : await moduleMissing(workspace, sys, input.module);
    if (missing) return PrimitiveScript.#refuse(command, [...diagnostics, missing]);
    if (!hasConstant) diagnostics.push(PrimitiveScript.#sourceMissing("Constant", constantPath));
    if (!hasDictionary) diagnostics.push(PrimitiveScript.#sourceMissing("Dictionary", dictionaryPath));
    if (workflowStatus(diagnostics) === "failed")
      return PrimitiveScript.#report(command, sys, changedFiles, diagnostics);

    let constantContent = await sys.readFile(constantPath);
    let dictionaryContent = await sys.readFile(dictionaryPath);
    const fieldBuilderName = viaBuilderParameterName(constantContent, inputClassName) ?? "field";
    if (hasConstantInputField(constantContent, inputClassName, input.field)) {
      diagnostics.push({
        severity: "error",
        code: "primitive-field-exists",
        input: "field",
        message: `Field "${input.field}" already exists in ${constantPath}.`,
      });
    }

    if (enumValues) {
      const enumClassName = `${moduleClassName}${capitalize(input.field)}`;
      const enumName = `${lowerlize(moduleClassName)}${capitalize(input.field)}`;
      constantContent = insertEnumClass(ensureEnumImport(constantContent), enumClassName, enumName, enumValues);
      dictionaryContent = ensureConstantTypeImport(dictionaryContent, `./${input.module}.constant`, enumClassName);
      input.type = enumClassName;
      const enumDictionary = insertDictionaryEnum(dictionaryContent, enumClassName, enumName, enumValues);
      if (!enumDictionary) {
        diagnostics.push({
          severity: "error",
          code: "primitive-dictionary-shape-unsupported",
          message: `Could not find a safe enum insertion point in ${dictionaryPath}.`,
        });
      } else {
        dictionaryContent = enumDictionary;
      }
    }
    if (!enumValues && normalizedType) {
      input.type = normalizedType;
      const defaultCoercion = coerceFieldDefault(input.type, input.defaultValue);
      if (defaultCoercion.diagnostic) diagnostics.push(defaultCoercion.diagnostic);
      constantContent = await withFieldTypeImport(
        sys,
        input.module,
        { type: input.type, optional: input.optional === true },
        constantContent,
        diagnostics,
      );
      if (input.type === "Date" && defaultCoercion.expression)
        constantContent = ensureBaseImport(constantContent, "dayjs");
    }
    if (enumValues) {
      const defaultCoercion = coerceFieldDefault("enum", input.defaultValue, { enumValues });
      if (defaultCoercion.diagnostic) diagnostics.push(defaultCoercion.diagnostic);
    }

    const nextConstantContent = insertIntoObject(
      constantContent,
      inputClassName,
      `${input.field}: ${fieldExpression(input.type, input.defaultValue, { enumValues, builderName: fieldBuilderName, optional: input.optional === true })},`,
    );
    const nextConstantContentWithLight =
      nextConstantContent && input.includeInLight
        ? insertLightProjectionField(nextConstantContent, moduleClassName, input.field)
        : nextConstantContent;
    const nextDictionaryContent = insertDictionaryModelField(dictionaryContent, moduleClassName, input.field);
    diagnostics.push(
      ...PrimitiveScript.#editedFieldDiagnostics(input, {
        field: input.field,
        moduleClassName,
        inputClassName,
        constantPath,
        dictionaryPath,
        nextConstantContent,
        nextConstantContentWithLight,
        nextDictionaryContent,
      }),
    );

    const template = input.surfaces?.includes("template")
      ? await PrimitiveScript.#templateFieldEdit(sys, {
          moduleName: input.module,
          field: input.field,
          type: input.type,
          moduleClassName,
          templatePath,
          isEnum: !!enumValues,
        })
      : { content: undefined, diagnostics: [] };
    diagnostics.push(...template.diagnostics);
    const nextTemplateContent = template.content;

    if (!dryRun && workflowStatus(diagnostics) === "passed" && nextConstantContentWithLight && nextDictionaryContent) {
      await sys.writeFile(constantPath, nextConstantContentWithLight);
      await sys.writeFile(dictionaryPath, nextDictionaryContent);
      changedFiles.push(
        sourceFile(sys, constantPath, "modify", "Field source shape was updated."),
        sourceFile(sys, dictionaryPath, "modify", "Field dictionary labels were updated."),
      );
      if (nextTemplateContent !== undefined && nextTemplateContent !== null) {
        await sys.writeFile(templatePath, nextTemplateContent);
        changedFiles.push(sourceFile(sys, templatePath, "modify", "Template field surface was updated."));
      }
    }

    return PrimitiveScript.#report(command, sys, changedFiles, diagnostics);
  }

  static #fieldInputDiagnostics(
    sys: Sys | null,
    input: AddFieldInput,
    enumValues: string[] | null,
  ): WorkflowDiagnostic[] {
    const ambiguousNumberTypes = new Set(["number", "numeric"]);
    return compactDiagnostics([
      !sys && PrimitiveScript.#targetMissing(),
      PrimitiveScript.#moduleProblem(input.module),
      input.field ? PrimitiveScript.#fieldProblem(input.field) : PrimitiveScript.#inputMissing("field"),
      !input.type && PrimitiveScript.#inputMissing("type"),
      enumValues?.length === 0 && PrimitiveScript.#inputMissing("values", "Enum values are required."),
      input.type && ambiguousNumberTypes.has(input.type.toLowerCase())
        ? {
            severity: "error",
            code: "primitive-field-type-unsupported",
            message: `Field type "${input.type}" is ambiguous in Akan. Use Int for integer fields or Float for decimal fields.`,
            input: "type",
          }
        : null,
      input.type && input.type.toLowerCase() === "upload"
        ? {
            severity: "error",
            code: "primitive-field-type-upload-misuse",
            message:
              "Upload is not a model field type. Declare an image/file field as a relation to the File model (e.g. field(File)); Upload is only valid in a { fileUpload: true } signal body. Note the File model is provided by the shared file library.",
            input: "type",
          }
        : null,
    ] as WorkflowDiagnostic[]);
  }

  static #editedFieldDiagnostics(
    input: AddFieldInput,
    {
      field,
      moduleClassName,
      inputClassName,
      constantPath,
      dictionaryPath,
      nextConstantContent,
      nextConstantContentWithLight,
      nextDictionaryContent,
    }: {
      field: string;
      moduleClassName: string;
      inputClassName: string;
      constantPath: string;
      dictionaryPath: string;
      nextConstantContent: string | null;
      nextConstantContentWithLight: string | null;
      nextDictionaryContent: string | null;
    },
  ): WorkflowDiagnostic[] {
    const diagnostics: WorkflowDiagnostic[] = [];
    if (
      nextConstantContentWithLight &&
      (input.type === "Int" || input.type === "Float") &&
      new RegExp(`\\b${field}\\s*:\\s*field\\(${input.type}, \\{ default: "`, "m").test(nextConstantContentWithLight)
    ) {
      diagnostics.push({
        severity: "error",
        code: "primitive-default-value-invalid",
        input: "default",
        failureScope: "source-change",
        message: `Generated ${input.type} default for "${field}" would be a string literal; refusing to write source.`,
      });
    }
    if (
      nextConstantContentWithLight &&
      (input.type === "Int" || input.type === "Float") &&
      !inspectConstantStructure(nextConstantContentWithLight, inputClassName, moduleClassName).baseImports.includes(
        input.type,
      )
    ) {
      diagnostics.push({
        severity: "error",
        code: "primitive-base-type-import-missing",
        failureScope: "source-change",
        message: `Generated source for ${field} requires ${input.type} import from "akanjs/base".`,
      });
    }
    if (!nextConstantContent) {
      diagnostics.push({
        severity: "error",
        code: "primitive-constant-shape-unsupported",
        message: `Could not find ${inputClassName} object shape in ${constantPath}. Give its via() a \`(field) => ({ … })\` argument, or add the field by hand.`,
      });
    }
    if (nextConstantContent && input.includeInLight && !nextConstantContentWithLight) {
      diagnostics.push({
        severity: "warning",
        code: "primitive-light-projection-shape-unsupported",
        failureScope: "source-change",
        message: `Could not find a safe Light${moduleClassName} projection insertion point in ${constantPath}.`,
      });
    }
    if (!nextDictionaryContent) {
      diagnostics.push({
        severity: "error",
        code: "primitive-dictionary-shape-unsupported",
        message: `Could not find ${moduleClassName} dictionary model shape in ${dictionaryPath}.`,
      });
    }
    if (nextConstantContentWithLight && !hasConstantInputField(nextConstantContentWithLight, inputClassName, field)) {
      diagnostics.push({
        severity: "error",
        code: "primitive-post-edit-constant-verify-failed",
        failureScope: "source-change",
        message: `Edited ${constantPath} did not contain "${field}" in ${inputClassName}.`,
      });
    }
    if (nextDictionaryContent && !hasDictionaryModelField(nextDictionaryContent, moduleClassName, field)) {
      diagnostics.push({
        severity: "error",
        code: "primitive-post-edit-dictionary-verify-failed",
        failureScope: "source-change",
        message: `Edited ${dictionaryPath} did not contain "${field}" in .model<${moduleClassName}>.`,
      });
    }
    return diagnostics;
  }

  static async #templateFieldEdit(
    sys: Sys,
    { moduleName, field, type, moduleClassName, templatePath, isEnum }: TemplateFieldEditInput,
  ): Promise<{ content: string | null | undefined; diagnostics: WorkflowDiagnostic[] }> {
    const policy = addFieldUiPolicyForType(isEnum ? "enum" : type);
    if (!(await sys.exists(templatePath)))
      return {
        content: undefined,
        diagnostics: [
          {
            severity: "warning",
            code: "primitive-template-missing",
            failureScope: "source-change",
            message: `Template source file was not found: ${templatePath}. Auto-edit skipped; add the field to the Template form manually if this module renders one.`,
          },
        ],
      };
    if (!policy.autoTemplateSupported || policy.component === "Field.ToggleSelect")
      return {
        content: undefined,
        diagnostics: [
          {
            severity: "warning",
            code: "primitive-template-component-manual",
            failureScope: "source-change",
            message: `Template auto insertion for ${policy.component} is not supported because option binding must be confirmed. Candidate position: inside Layout.Template near existing Field components in ${templatePath}.`,
          },
        ],
      };
    const content = insertTemplateField({
      content: await sys.readFile(templatePath),
      moduleName: moduleName,
      moduleClassName,
      fieldName: field,
      component: policy.component,
    });
    return {
      content,
      diagnostics: content
        ? []
        : [
            {
              severity: "warning",
              code: "primitive-template-shape-unsupported",
              failureScope: "source-change",
              message: `Could not find a safe Template insertion point in ${templatePath}. Expected generated ${moduleName}Form hook and Layout.Template closing tag; candidate position is the existing field list before </Layout.Template>.`,
            },
          ],
    };
  }

  async addMutation(workspace: Workspace, input: AddMutationInput) {
    const sys = await resolveWorkflowSys(workspace, input.app);
    if (!sys || !input.module || !input.mutation)
      return PrimitiveScript.#refuse(
        "add-mutation",
        compactDiagnostics([
          !sys && PrimitiveScript.#targetMissing(),
          !input.module && PrimitiveScript.#inputMissing("module"),
          !input.mutation && PrimitiveScript.#inputMissing("mutation", "Mutation name is required."),
        ]),
      );
    return await PrimitiveScript.#inTurn(workspace, "add-mutation", async () => {
      const { diagnostics, files } = await MutationScaffold.build(sys, input);
      return await PrimitiveScript.#writeScaffold("add-mutation", sys, files, diagnostics);
    });
  }

  async createInteraction(workspace: Workspace, input: CreateInteractionInput) {
    const sys = await resolveWorkflowSys(workspace, input.app);
    if (!sys) return PrimitiveScript.#refuse("create-interaction", [PrimitiveScript.#targetMissing()]);
    const { diagnostics, files } = await InteractionScaffold.build(sys, input.interaction);
    return await PrimitiveScript.#writeScaffold("create-interaction", sys, files, diagnostics);
  }

  async addSlice(workspace: Workspace, input: AddSliceInput) {
    const add = async () => await this.#addSliceToSources(workspace, input);
    return await PrimitiveScript.#inTurn(workspace, "add-slice", add);
  }

  async #addSliceToSources(workspace: Workspace, input: AddSliceInput) {
    const moduleClassName = input.module ? moduleComponentName(input.module) : "";
    const serviceRef = lowerlize(moduleClassName);
    const name = input.slice;
    const queryName = name ? `query${capitalize(name)}` : null;
    const filtered = await PrimitiveScript.#sliceOverFilter(workspace, input);
    return await this.#writeServiceSignalEntry(workspace, {
      command: "add-slice",
      app: input.app,
      module: input.module,
      entryKind: "slice",
      entryName: name,
      requiredInput: "slice",
      serviceMethod:
        name && queryName && !filtered
          ? {
              name: queryName,
              block: [
                `  ${queryName}() {`,
                `    // TODO(service): return a QueryOf for the ${name} slice`,
                `    return {};`,
                `  }`,
              ].join("\n"),
            }
          : null,
      signal:
        name && queryName
          ? {
              className: `${moduleClassName}Slice`,
              entryLine: [
                `${name}: init({ guards: [None] })`,
                ...(filtered?.args ?? []).map((arg) => `    ${arg.link}`),
                `    .exec(function (${(filtered?.args ?? []).map((arg) => arg.name).join(", ")}) {`,
                `      return this.${serviceRef}Service.${queryName}(${(filtered?.args ?? []).map((arg) => arg.passed).join(", ")});`,
                `    }),`,
              ].join("\n"),
              param: { mode: "positional", name: "init" },
              withImports: filtered?.withImports,
              argNames: filtered?.args.map((arg) => arg.name) ?? [],
            }
          : null,
    });
  }

  static async #sliceOverFilter(workspace: Workspace, { app, module, slice }: AddSliceInput) {
    const sys = module && slice ? await resolveWorkflowSys(workspace, app) : null;
    if (!sys || !module || !slice) return null;
    const { document } = moduleSourcePaths(module);
    if (!(await sys.exists(document))) return null;
    return FilterSource.sliceOver(await sys.readFile(document), `${moduleComponentName(module)}Filter`, slice);
  }

  async renameKey(workspace: Workspace, input: RenameKeyInput) {
    const changedFiles: PrimitiveChangedFile[] = [];
    const diagnostics = await PrimitiveScript.#inTurn(workspace, "rename-key", async () => {
      const renamed = await KeyRename.build(workspace, input);
      if (workflowStatus(renamed.diagnostics) === "passed")
        for (const file of renamed.files) {
          await workspace.writeFile(file.path, file.content, { silent: true });
          changedFiles.push({ path: file.path, action: file.action, reason: file.reason });
        }
      return renamed.diagnostics;
    });
    const targets = KeyRename.targetsOf(changedFiles);
    const names = targets.map((target) => target.slice(target.indexOf("/") + 1));
    return createPrimitiveWriteReport({
      command: "rename-key",
      changedFiles,
      generatedFiles: targets.flatMap((target) =>
        generatedFilePathsForTarget(target, "Generated files may change after sync."),
      ),
      validationCommands: names.flatMap(validationCommandsForTarget),
      diagnostics,
      nextActions: names.flatMap(nextActionsForTarget),
    });
  }

  async #writeServiceSignalEntry(
    workspace: Workspace,
    spec: {
      command: string;
      app: string | null;
      module: string | null;
      entryKind: "mutation" | "slice";
      entryName: string | null;
      requiredInput: string;
      serviceMethod: { name: string; block: string } | null;
      signal: {
        className: string;
        entryLine: string;
        param: FactoryParamPlan;
        withImports?: (content: string) => string;
        argNames: string[];
      } | null;
    },
  ) {
    const sys = await resolveWorkflowSys(workspace, spec.app);
    const diagnostics = compactDiagnostics([
      !sys && PrimitiveScript.#targetMissing(),
      !spec.module && PrimitiveScript.#inputMissing("module"),
      !spec.entryName &&
        PrimitiveScript.#inputMissing(spec.requiredInput, `${capitalize(spec.requiredInput)} name is required.`),
    ]);
    if (!sys || !spec.module || !spec.entryName || !spec.signal)
      return PrimitiveScript.#refuse(spec.command, diagnostics);

    const { service: servicePath, signal: signalPath, dictionary: dictionaryPath } = moduleSourcePaths(spec.module);
    const changedFiles: PrimitiveChangedFile[] = [];
    const [hasServiceFile, hasSignalFile] = await Promise.all([sys.exists(servicePath), sys.exists(signalPath)]);
    if (!hasServiceFile) diagnostics.push(PrimitiveScript.#sourceMissing("Service", servicePath));
    if (!hasSignalFile) diagnostics.push(PrimitiveScript.#sourceMissing("Signal", signalPath));
    if (workflowStatus(diagnostics) === "failed")
      return PrimitiveScript.#report(spec.command, sys, changedFiles, diagnostics);

    const serviceClassName = `${moduleComponentName(spec.module)}Service`;
    const serviceContent = await sys.readFile(servicePath);
    const signalContent = await sys.readFile(signalPath);
    const stub = spec.serviceMethod;
    const serviceMethodExists = !!stub && hasClassMethod(serviceContent, serviceClassName, stub.name);
    if (serviceMethodExists) {
      diagnostics.push({
        severity: "error",
        code: "primitive-service-method-exists",
        input: spec.requiredInput,
        message: `Method "${stub.name}" already exists in ${serviceClassName}.`,
      });
    }
    if (hasSignalFactoryEntry(signalContent, spec.signal.className, spec.entryName)) {
      diagnostics.push({
        severity: "error",
        code: "primitive-signal-entry-exists",
        input: spec.requiredInput,
        message: `Entry "${spec.entryName}" already exists in ${spec.signal.className}.`,
      });
    }

    const nextServiceContent =
      serviceMethodExists || !stub ? serviceContent : insertClassMethod(serviceContent, serviceClassName, stub.block);
    // `None` refuses every caller until the author names a guard; a guardless entry would serve unguarded over HTTP.
    const insertedSignalContent = insertSignalFactoryEntry(
      signalContent,
      spec.signal.className,
      spec.entryName,
      spec.signal.entryLine,
      spec.signal.param,
    );
    const nextSignalContent = insertedSignalContent
      ? ensureNamedImport(
          spec.signal.withImports?.(insertedSignalContent) ?? insertedSignalContent,
          "akanjs/signal",
          "None",
        )
      : insertedSignalContent;
    const nextDictionaryContent = (await sys.exists(dictionaryPath))
      ? insertDictionarySliceEntry(
          await sys.readFile(dictionaryPath),
          moduleComponentName(spec.module),
          spec.entryName,
          spec.signal.argNames,
        )
      : null;
    if (!nextServiceContent) {
      diagnostics.push({
        severity: "error",
        code: "primitive-service-shape-unsupported",
        message: `Could not find ${serviceClassName} class body in ${servicePath}.`,
      });
    }
    if (!nextSignalContent) {
      diagnostics.push({
        severity: "error",
        code: "primitive-signal-shape-unsupported",
        message: `Could not find a safe insertion point in ${spec.signal.className} within ${signalPath}. Ensure the class exists and its factory returns an object literal.`,
      });
    }
    if (nextServiceContent && hasSourceParseErrors(nextServiceContent, "service.ts")) {
      diagnostics.push({
        severity: "error",
        code: "primitive-post-edit-service-parse-failed",
        failureScope: "source-change",
        message: `Edited ${servicePath} did not parse cleanly; refusing to write source.`,
      });
    }
    if (nextSignalContent && hasSourceParseErrors(nextSignalContent, "signal.ts")) {
      diagnostics.push({
        severity: "error",
        code: "primitive-post-edit-signal-parse-failed",
        failureScope: "source-change",
        message: `Edited ${signalPath} did not parse cleanly; refusing to write source.`,
      });
    }
    if (nextSignalContent && !hasSignalFactoryEntry(nextSignalContent, spec.signal.className, spec.entryName)) {
      diagnostics.push({
        severity: "error",
        code: "primitive-post-edit-signal-verify-failed",
        failureScope: "source-change",
        message: `Edited ${signalPath} did not contain entry "${spec.entryName}" in ${spec.signal.className}.`,
      });
    }

    if (workflowStatus(diagnostics) === "passed" && nextServiceContent && nextSignalContent) {
      if (stub) {
        await sys.writeFile(servicePath, nextServiceContent);
        changedFiles.push(sourceFile(sys, servicePath, "modify", `Service ${spec.entryKind} was added.`));
      }
      await sys.writeFile(signalPath, nextSignalContent);
      changedFiles.push(sourceFile(sys, signalPath, "modify", `Signal ${spec.entryKind} was added.`));
      if (nextDictionaryContent) {
        await sys.writeFile(dictionaryPath, nextDictionaryContent);
        changedFiles.push(sourceFile(sys, dictionaryPath, "modify", `Dictionary ${spec.entryKind} was added.`));
      }
    }

    return PrimitiveScript.#report(spec.command, sys, changedFiles, diagnostics);
  }

  static async #writeScaffold(command: string, sys: Sys, files: ScaffoldFile[], diagnostics: WorkflowDiagnostic[]) {
    const changedFiles: PrimitiveChangedFile[] = [];
    if (workflowStatus(diagnostics) === "passed") {
      for (const file of files) {
        //? Silent: the report lists every file, and `-o json` must print nothing but the report.
        await sys.writeFile(file.path, file.content, { silent: true });
        changedFiles.push(sourceFile(sys, file.path, file.action, file.reason));
      }
    }
    return PrimitiveScript.#report(command, sys, changedFiles, diagnostics);
  }

  //? An agent sends its calls side by side: each writes a file back whole, so the last one drops the others' edits.
  static async #inTurn<T>(workspace: Workspace, command: string, write: () => Promise<T>) {
    return await CodegenLock.run(workspace.workspaceRoot, command, write);
  }

  static #refuse(command: string, diagnostics: WorkflowDiagnostic[]) {
    return createPrimitiveWriteReport({
      command,
      changedFiles: [],
      generatedFiles: [],
      validationCommands: [],
      diagnostics,
      nextActions: [],
    });
  }

  static #report(command: string, sys: Sys, changedFiles: PrimitiveChangedFile[], diagnostics: WorkflowDiagnostic[]) {
    const failed = workflowStatus(diagnostics) === "failed";
    return createPrimitiveWriteReport({
      command,
      changedFiles,
      generatedFiles: failed ? [] : generatedFilesForSync(sys),
      validationCommands: failed ? [] : validationCommandsForTarget(sys.name),
      diagnostics,
      nextActions: failed ? [] : nextActionsForTarget(sys.name),
    });
  }

  static #targetMissing(): WorkflowDiagnostic {
    return { severity: "error", code: "primitive-target-missing", message: "Target app or library was not found." };
  }

  static #inputMissing(input: string, message = `${capitalize(input)} is required.`): WorkflowDiagnostic {
    return { severity: "error", code: "primitive-input-missing", message, input };
  }

  static #fieldProblem(name: string): WorkflowDiagnostic | null {
    const problem = fieldNameProblem(name);
    return problem
      ? { severity: "error", code: "primitive-input-invalid", message: `"field" ${problem}.`, input: "field" }
      : null;
  }

  static #moduleProblem(module: string | null): WorkflowDiagnostic | null {
    if (!module) return PrimitiveScript.#inputMissing("module");
    const message = plainNameProblem("module", module);
    return message ? { severity: "error", code: "primitive-input-invalid", message, input: "module" } : null;
  }

  static #sourceMissing(kind: string, path: string): WorkflowDiagnostic {
    return {
      severity: "error",
      code: "primitive-source-missing",
      message: `${kind} source file was not found: ${path}.`,
    };
  }
}
