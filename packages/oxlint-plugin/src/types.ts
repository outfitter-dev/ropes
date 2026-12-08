export interface AstNode {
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

export interface StringLiteralNode extends AstNode {
  readonly value: string;
}

export interface IdentifierNode extends AstNode {
  readonly name: string;
}

export interface ImportSpecifierNode extends AstNode {
  readonly local?: IdentifierNode;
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

export interface TSLiteralTypeNode extends AstNode {
  readonly literal?: AstNode;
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
  readonly ExportAllDeclaration?: (node: ExportAllDeclarationNode) => void;
  readonly ExportNamedDeclaration?: (node: ExportNamedDeclarationNode) => void;
  readonly ImportDeclaration?: (node: ImportDeclarationNode) => void;
  readonly ImportExpression?: (node: ImportExpressionNode) => void;
  readonly TSImportEqualsDeclaration?: (
    node: TSImportEqualsDeclarationNode
  ) => void;
  readonly TSImportType?: (node: TSImportTypeNode) => void;
}

export interface RuleContext {
  readonly cwd: string;
  readonly filename: string;
  readonly options: readonly unknown[];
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
