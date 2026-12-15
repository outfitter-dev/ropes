export interface AstNode {
  readonly parent?: AstNode | null;
  readonly range: readonly [number, number];
  readonly type: string;
}

export interface LiteralNode extends AstNode {
  readonly type: "Literal";
  readonly value: unknown;
}

export interface TemplateElementNode extends AstNode {
  readonly value: {
    readonly cooked?: string | null;
  };
}

export interface TemplateLiteralNode extends AstNode {
  readonly expressions: readonly AstNode[];
  readonly quasis: readonly TemplateElementNode[];
  readonly type: "TemplateLiteral";
}

export interface TaggedTemplateNode extends AstNode {
  readonly tag: AstNode;
  readonly quasi: TemplateLiteralNode;
}

export interface StringLiteralNode extends AstNode {
  readonly value: string;
}

export interface IdentifierNode extends AstNode {
  readonly name: string;
}

export interface ImportSpecifierNode extends AstNode {
  readonly imported?: IdentifierNode;
  readonly local?: IdentifierNode;
}

export interface VariableDeclaratorNode extends AstNode {
  readonly id?: AstNode;
  readonly init?: AstNode | null;
}

export interface ArrayExpressionNode extends AstNode {
  readonly elements?: readonly (AstNode | null)[];
}

export interface PropertyNode extends AstNode {
  readonly computed?: boolean;
  readonly key?: AstNode;
  readonly shorthand?: boolean;
  readonly value?: AstNode;
}

export interface SpreadElementNode extends AstNode {
  readonly argument?: AstNode;
}

export interface ObjectExpressionNode extends AstNode {
  readonly properties?: readonly AstNode[];
}

export interface MemberExpressionNode extends AstNode {
  readonly computed?: boolean;
  readonly object?: AstNode;
  readonly property?: AstNode;
}

export interface CallExpressionNode extends AstNode {
  readonly arguments?: readonly AstNode[];
  readonly callee?: AstNode;
}

export interface BinaryExpressionNode extends AstNode {
  readonly left?: AstNode;
  readonly operator?: string;
  readonly right?: AstNode;
}

export interface FunctionLikeNode extends AstNode {
  readonly async?: boolean;
  readonly body?: AstNode;
  readonly generator?: boolean;
  readonly id?: IdentifierNode | null;
  readonly params?: readonly AstNode[];
}

export interface MethodDefinitionNode extends AstNode {
  readonly kind?: string;
  readonly value?: AstNode;
}

export interface ClassLikeNode extends AstNode {
  readonly body?: AstNode & { readonly body?: readonly AstNode[] };
}

export interface ExportSpecifierNode extends AstNode {
  readonly local?: IdentifierNode;
}

export interface ImportDeclarationNode extends AstNode {
  readonly source: StringLiteralNode;
  readonly specifiers?: readonly ImportSpecifierNode[];
}

export interface ExportNamedDeclarationNode extends AstNode {
  readonly source: StringLiteralNode | null;
  readonly specifiers?: readonly ExportSpecifierNode[];
}

export interface ExportAllDeclarationNode extends AstNode {
  readonly source: StringLiteralNode;
}

export interface ImportExpressionNode extends AstNode {
  readonly source: AstNode;
}

export interface TSImportTypeNode extends AstNode {
  readonly argument?: AstNode;
  readonly parameter?: AstNode;
  readonly source?: AstNode;
}

export interface TSExternalModuleReferenceNode extends AstNode {
  readonly expression?: AstNode;
}

export interface TSImportEqualsDeclarationNode extends AstNode {
  readonly moduleReference?: TSExternalModuleReferenceNode;
}

export interface VisitorObject {
  readonly ArrowFunctionExpression?: (node: FunctionLikeNode) => void;
  readonly "ArrowFunctionExpression:exit"?: (node: FunctionLikeNode) => void;
  readonly BinaryExpression?: (node: BinaryExpressionNode) => void;
  readonly BlockStatement?: (node: AstNode) => void;
  readonly "BlockStatement:exit"?: (node: AstNode) => void;
  readonly CallExpression?: (node: CallExpressionNode) => void;
  readonly ExportAllDeclaration?: (node: ExportAllDeclarationNode) => void;
  readonly ExportNamedDeclaration?: (node: ExportNamedDeclarationNode) => void;
  readonly FunctionDeclaration?: (node: FunctionLikeNode) => void;
  readonly "FunctionDeclaration:exit"?: (node: FunctionLikeNode) => void;
  readonly FunctionExpression?: (node: FunctionLikeNode) => void;
  readonly "FunctionExpression:exit"?: (node: FunctionLikeNode) => void;
  readonly ImportDeclaration?: (node: ImportDeclarationNode) => void;
  readonly ImportExpression?: (node: ImportExpressionNode) => void;
  readonly TaggedTemplateExpression?: (node: TaggedTemplateNode) => void;
  readonly TSImportEqualsDeclaration?: (
    node: TSImportEqualsDeclarationNode
  ) => void;
  readonly TSImportType?: (node: TSImportTypeNode) => void;
  readonly VariableDeclarator?: (node: VariableDeclaratorNode) => void;
}

/** The subset of Oxlint's lexical scope API used to follow local bindings. */
export type Definition =
  | { readonly type: "FunctionName"; readonly node: FunctionLikeNode }
  | {
      readonly type: "Parameter";
      readonly node: FunctionLikeNode;
      readonly name: IdentifierNode;
    }
  | { readonly type: "Variable"; readonly node: VariableDeclaratorNode }
  | {
      readonly type: "ImportBinding";
      readonly node: ImportSpecifierNode | TSImportEqualsDeclarationNode;
      readonly parent: ImportDeclarationNode | TSImportEqualsDeclarationNode;
    }
  | { readonly type: "ClassName"; readonly node: ClassLikeNode }
  | {
      readonly type: "CatchClause" | "ImplicitGlobalVariable";
    };

export interface Binding {
  readonly defs: readonly Definition[];
  readonly name: string;
  readonly references: readonly {
    readonly init?: boolean;
    readonly isWrite: () => boolean;
  }[];
}

export interface LexicalScope {
  readonly set: ReadonlyMap<string, Binding>;
  readonly upper: LexicalScope | null;
}

export interface RuleContext {
  readonly cwd: string;
  readonly filename: string;
  readonly options: readonly unknown[];
  readonly sourceCode: { readonly getScope: (node: AstNode) => LexicalScope };
  readonly report: (descriptor: {
    readonly data?: Readonly<Record<string, string>>;
    readonly messageId: string;
    readonly node: AstNode;
  }) => void;
}

export interface Rule {
  readonly create: (context: RuleContext) => VisitorObject;
  readonly meta: {
    readonly docs: {
      readonly description: string;
    };
    readonly messages: Readonly<Record<string, string>>;
    readonly schema: readonly unknown[];
    readonly type: "layout" | "problem" | "suggestion";
  };
}

export interface Plugin {
  readonly meta: {
    readonly name: string;
  };
  readonly rules: Readonly<Record<string, Rule>>;
}
