interface Position {
  line: number;
  column: number;
}

interface BaseNode {
  parent?: AstNode;
  range: [number, number];
  loc: { start: Position; end: Position };
}

export interface Program extends BaseNode {
  type: "Program";
  body: AstNode[];
}

export interface Identifier extends BaseNode {
  type: "Identifier";
  name: string;
}

export interface PrivateIdentifier extends BaseNode {
  type: "PrivateIdentifier";
  name: string;
}

export interface Literal extends BaseNode {
  type: "Literal";
  value: string | number | boolean | bigint | RegExp | null;
  raw: string;
}

export interface ThisExpression extends BaseNode {
  type: "ThisExpression";
}

export interface ObjectPattern extends BaseNode {
  type: "ObjectPattern";
  properties: AstNode[];
}

export interface TemplateElement extends BaseNode {
  type: "TemplateElement";
  value: { raw: string; cooked: string | null };
  tail: boolean;
}

export interface TemplateLiteral extends BaseNode {
  type: "TemplateLiteral";
  quasis: TemplateElement[];
  expressions: AstNode[];
}

export interface MemberExpression extends BaseNode {
  type: "MemberExpression";
  object: AstNode;
  property: AstNode;
  computed: boolean;
  optional: boolean;
}

export interface CallExpression extends BaseNode {
  type: "CallExpression";
  callee: AstNode;
  arguments: AstNode[];
  optional: boolean;
}

export interface NewExpression extends BaseNode {
  type: "NewExpression";
  callee: AstNode;
  arguments: AstNode[];
}

export interface ChainExpression extends BaseNode {
  type: "ChainExpression";
  expression: AstNode;
}

export interface UnaryExpression extends BaseNode {
  type: "UnaryExpression";
  operator: string;
  argument: AstNode;
}

export interface AwaitExpression extends BaseNode {
  type: "AwaitExpression";
  argument: AstNode;
}

export interface LogicalExpression extends BaseNode {
  type: "LogicalExpression";
  operator: string;
  left: AstNode;
  right: AstNode;
}

export interface AssignmentExpression extends BaseNode {
  type: "AssignmentExpression";
  operator: string;
  left: AstNode;
  right: AstNode;
}

export interface AssignmentPattern extends BaseNode {
  type: "AssignmentPattern";
  left: AstNode;
  right: AstNode;
}

export interface ConditionalExpression extends BaseNode {
  type: "ConditionalExpression";
  test: AstNode;
  consequent: AstNode;
  alternate: AstNode;
}

export interface ObjectExpression extends BaseNode {
  type: "ObjectExpression";
  properties: (Property | SpreadElement)[];
}

export interface Property extends BaseNode {
  type: "Property";
  key: AstNode;
  value: AstNode;
  computed: boolean;
  shorthand: boolean;
  method: boolean;
  kind: "init" | "get" | "set";
}

export interface SpreadElement extends BaseNode {
  type: "SpreadElement";
  argument: AstNode;
}

export interface ArrayExpression extends BaseNode {
  type: "ArrayExpression";
  elements: (AstNode | null)[];
}

export interface ArrowFunctionExpression extends BaseNode {
  type: "ArrowFunctionExpression";
  params: AstNode[];
  body: AstNode;
  async: boolean;
}

export interface FunctionExpression extends BaseNode {
  type: "FunctionExpression";
  id: Identifier | null;
  params: AstNode[];
  body: BlockStatement;
  async: boolean;
}

export interface FunctionDeclaration extends BaseNode {
  type: "FunctionDeclaration";
  id: Identifier | null;
  params: AstNode[];
  body: BlockStatement;
  async: boolean;
}

export interface BlockStatement extends BaseNode {
  type: "BlockStatement";
  body: AstNode[];
}

export interface ExpressionStatement extends BaseNode {
  type: "ExpressionStatement";
  expression: AstNode;
  directive?: string;
}

export interface ReturnStatement extends BaseNode {
  type: "ReturnStatement";
  argument: AstNode | null;
}

export interface ThrowStatement extends BaseNode {
  type: "ThrowStatement";
  argument: AstNode;
}

export interface IfStatement extends BaseNode {
  type: "IfStatement";
  test: AstNode;
  consequent: AstNode;
  alternate: AstNode | null;
}

export interface ForStatement extends BaseNode {
  type: "ForStatement";
  init: AstNode | null;
  test: AstNode | null;
  update: AstNode | null;
  body: AstNode;
}

export interface ForOfStatement extends BaseNode {
  type: "ForOfStatement";
  left: AstNode;
  right: AstNode;
  body: AstNode;
}

export interface ForInStatement extends BaseNode {
  type: "ForInStatement";
  left: AstNode;
  right: AstNode;
  body: AstNode;
}

export interface WhileStatement extends BaseNode {
  type: "WhileStatement";
  test: AstNode;
  body: AstNode;
}

export interface DoWhileStatement extends BaseNode {
  type: "DoWhileStatement";
  test: AstNode;
  body: AstNode;
}

export interface SwitchCase extends BaseNode {
  type: "SwitchCase";
  test: AstNode | null;
  consequent: AstNode[];
}

export interface CatchClause extends BaseNode {
  type: "CatchClause";
  param: AstNode | null;
  body: BlockStatement;
}

export interface VariableDeclaration extends BaseNode {
  type: "VariableDeclaration";
  declarations: VariableDeclarator[];
}

export interface VariableDeclarator extends BaseNode {
  type: "VariableDeclarator";
  id: AstNode;
  init: AstNode | null;
}

export interface ClassDeclaration extends BaseNode {
  type: "ClassDeclaration";
  id: Identifier | null;
  superClass: AstNode | null;
  body: ClassBody;
}

export interface ClassExpression extends BaseNode {
  type: "ClassExpression";
  id: Identifier | null;
  superClass: AstNode | null;
  body: ClassBody;
}

export interface ClassBody extends BaseNode {
  type: "ClassBody";
  body: AstNode[];
}

export interface MethodDefinition extends BaseNode {
  type: "MethodDefinition";
  key: AstNode;
  value: FunctionExpression;
  kind: "constructor" | "method" | "get" | "set";
  static: boolean;
  computed: boolean;
}

export interface PropertyDefinition extends BaseNode {
  type: "PropertyDefinition";
  key: AstNode;
  value: AstNode | null;
  static: boolean;
  computed: boolean;
}

export interface AccessorProperty extends BaseNode {
  type: "AccessorProperty";
  key: AstNode;
  value: AstNode | null;
  static: boolean;
  computed: boolean;
}

export interface StaticBlock extends BaseNode {
  type: "StaticBlock";
  body: AstNode[];
}

export interface ImportDeclaration extends BaseNode {
  type: "ImportDeclaration";
  source: Literal;
  specifiers: (ImportSpecifier | ImportDefaultSpecifier | ImportNamespaceSpecifier)[];
  importKind: "type" | "value";
}

export interface ImportSpecifier extends BaseNode {
  type: "ImportSpecifier";
  imported: Identifier | Literal;
  local: Identifier;
  importKind: "type" | "value";
}

export interface ImportDefaultSpecifier extends BaseNode {
  type: "ImportDefaultSpecifier";
  local: Identifier;
}

export interface ImportNamespaceSpecifier extends BaseNode {
  type: "ImportNamespaceSpecifier";
  local: Identifier;
}

export interface ExportNamedDeclaration extends BaseNode {
  type: "ExportNamedDeclaration";
  declaration: AstNode | null;
  source: Literal | null;
  specifiers: ExportSpecifier[];
  exportKind: "type" | "value";
}

export interface ExportSpecifier extends BaseNode {
  type: "ExportSpecifier";
  local: Identifier | Literal;
  exported: Identifier | Literal;
  exportKind: "type" | "value";
}

export interface ExportDefaultDeclaration extends BaseNode {
  type: "ExportDefaultDeclaration";
  declaration: AstNode;
}

export interface ExportAllDeclaration extends BaseNode {
  type: "ExportAllDeclaration";
  source: Literal;
  exportKind: "type" | "value";
}

export interface ImportExpression extends BaseNode {
  type: "ImportExpression";
  source: AstNode;
}

export interface JSXIdentifier extends BaseNode {
  type: "JSXIdentifier";
  name: string;
}

export interface JSXNamespacedName extends BaseNode {
  type: "JSXNamespacedName";
  namespace: JSXIdentifier;
  name: JSXIdentifier;
}

export interface JSXAttribute extends BaseNode {
  type: "JSXAttribute";
  name: JSXIdentifier | JSXNamespacedName;
  value: AstNode | null;
}

export interface JSXExpressionContainer extends BaseNode {
  type: "JSXExpressionContainer";
  expression: AstNode;
}

export interface JSXOpeningElement extends BaseNode {
  type: "JSXOpeningElement";
  name: AstNode;
  attributes: AstNode[];
}

export interface JSXElement extends BaseNode {
  type: "JSXElement";
  openingElement: JSXOpeningElement;
  children: AstNode[];
}

export interface JSXText extends BaseNode {
  type: "JSXText";
  value: string;
}

export interface TSTypeReference extends BaseNode {
  type: "TSTypeReference";
  typeName: AstNode;
}

export interface TSQualifiedName extends BaseNode {
  type: "TSQualifiedName";
  left: AstNode;
  right: Identifier;
}

export interface TSIndexedAccessType extends BaseNode {
  type: "TSIndexedAccessType";
  objectType: AstNode;
  indexType: AstNode;
}

export interface TSLiteralType extends BaseNode {
  type: "TSLiteralType";
  literal: AstNode;
}

export interface TSTemplateLiteralType extends BaseNode {
  type: "TSTemplateLiteralType";
  quasis: TemplateElement[];
}

export interface TSFunctionType extends BaseNode {
  type: "TSFunctionType";
}

export interface TSInterfaceDeclaration extends BaseNode {
  type: "TSInterfaceDeclaration";
  id: Identifier;
}

export interface TSTypeAliasDeclaration extends BaseNode {
  type: "TSTypeAliasDeclaration";
  id: Identifier;
}

export interface TSEnumMember extends BaseNode {
  type: "TSEnumMember";
  id: AstNode;
  initializer: AstNode | null;
}

export interface TSModuleDeclaration extends BaseNode {
  type: "TSModuleDeclaration";
  id: AstNode;
}

export interface TSExternalModuleReference extends BaseNode {
  type: "TSExternalModuleReference";
  expression: AstNode;
}

export interface TSImportType extends BaseNode {
  type: "TSImportType";
}

export interface ImportAttribute extends BaseNode {
  type: "ImportAttribute";
  key: AstNode;
  value: AstNode;
}

export interface TSAbstractMethodDefinition extends BaseNode {
  type: "TSAbstractMethodDefinition";
  key: AstNode;
  static: boolean;
}

export type AstNode =
  | Program
  | Identifier
  | PrivateIdentifier
  | Literal
  | ThisExpression
  | ObjectPattern
  | TemplateElement
  | TemplateLiteral
  | MemberExpression
  | CallExpression
  | NewExpression
  | ChainExpression
  | UnaryExpression
  | AwaitExpression
  | LogicalExpression
  | AssignmentExpression
  | AssignmentPattern
  | ConditionalExpression
  | ObjectExpression
  | Property
  | SpreadElement
  | ArrayExpression
  | ArrowFunctionExpression
  | FunctionExpression
  | FunctionDeclaration
  | BlockStatement
  | ExpressionStatement
  | ReturnStatement
  | ThrowStatement
  | IfStatement
  | ForStatement
  | ForOfStatement
  | ForInStatement
  | WhileStatement
  | DoWhileStatement
  | SwitchCase
  | CatchClause
  | VariableDeclaration
  | VariableDeclarator
  | ClassDeclaration
  | ClassExpression
  | ClassBody
  | MethodDefinition
  | PropertyDefinition
  | AccessorProperty
  | StaticBlock
  | ImportDeclaration
  | ImportSpecifier
  | ImportDefaultSpecifier
  | ImportNamespaceSpecifier
  | ExportNamedDeclaration
  | ExportSpecifier
  | ExportDefaultDeclaration
  | ExportAllDeclaration
  | ImportExpression
  | JSXIdentifier
  | JSXNamespacedName
  | JSXAttribute
  | JSXExpressionContainer
  | JSXOpeningElement
  | JSXElement
  | JSXText
  | TSTypeReference
  | TSQualifiedName
  | TSIndexedAccessType
  | TSLiteralType
  | TSTemplateLiteralType
  | TSFunctionType
  | TSInterfaceDeclaration
  | TSTypeAliasDeclaration
  | TSEnumMember
  | TSModuleDeclaration
  | TSExternalModuleReference
  | TSImportType
  | ImportAttribute
  | TSAbstractMethodDefinition;

export type FunctionNode = ArrowFunctionExpression | FunctionExpression | FunctionDeclaration;

export interface Comment {
  type: "Line" | "Block" | "Shebang" | "Hashbang";
  value: string;
  range: [number, number];
  loc: { start: Position; end: Position };
}
