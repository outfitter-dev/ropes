import { isIdentifier, isMemberExpression, unwrapExpr } from "./ast-helpers.ts";
import { bindingOf } from "./bindings.ts";
import type { Origins } from "./path-flow.ts";
import { pathFlow } from "./path-flow.ts";
import { pathValues } from "./path-values.ts";
import { normalizeOptionPath, relativeToCwd } from "./specifiers.ts";
import type {
  AstNode,
  BinaryExpressionNode,
  Binding,
  CallExpressionNode,
  Rule,
} from "./types.ts";

const EQUALITY_OPS = new Set(["==", "===", "!=", "!=="]);
const parseAllowFiles = (options: readonly unknown[]): ReadonlySet<string> => {
  const [first] = options;
  if (
    typeof first === "object" &&
    first !== null &&
    "allowFiles" in first &&
    Array.isArray(first.allowFiles)
  ) {
    return new Set(
      first.allowFiles
        .filter((item): item is string => typeof item === "string")
        .map(normalizeOptionPath)
    );
  }
  return new Set();
};

const pathOperand = (left: Origins, right: Origins): boolean =>
  (left.includes("relative") || left.includes("first")) &&
  right.includes("parent");

const methodCheck = (
  method: string | undefined,
  receiver: Origins,
  argument: Origins
): string | undefined => {
  if (method !== "startsWith" && method !== "includes") {
    return undefined;
  }
  if (
    receiver.includes("relative") &&
    (argument.includes("parent") || argument.includes("parentPrefix"))
  ) {
    return "relativeCheck";
  }
  if (
    method === "startsWith" &&
    receiver.includes("absolute") &&
    argument.includes("rootPrefix")
  ) {
    return "prefixCheck";
  }
  return undefined;
};

export const noInlinePathContainmentRule: Rule = {
  create(context) {
    const file = relativeToCwd(context.filename, context.cwd);
    if (parseAllowFiles(context.options).has(file)) {
      return {};
    }
    const flow = pathFlow(context.sourceCode);
    const values = pathValues(context.sourceCode, flow.lookup);
    const { read } = values;
    const branches = flow.visitors(read);

    // Nested operators of the same kind form a single short-circuit chain.
    // Keep independent groups, writes and comparisons of different bindings apart.
    const groups = new WeakMap<AstNode, AstNode>();
    const comparisons = new WeakMap<Binding, WeakMap<AstNode, Set<string>>>();
    const duplicate = (
      node: BinaryExpressionNode,
      operand: AstNode | undefined
    ) => {
      const { parent } = node;
      const id = unwrapExpr(operand);
      if (
        parent?.type !== "LogicalExpression" ||
        !isIdentifier(id) ||
        node.operator === undefined
      ) {
        return false;
      }
      const binding = bindingOf(context.sourceCode, id);
      if (!binding) {
        return false;
      }
      const group = groups.get(parent) ?? parent;
      const compared =
        comparisons.get(binding) ?? new WeakMap<AstNode, Set<string>>();
      comparisons.set(binding, compared);
      const operators = compared.get(group) ?? new Set<string>();
      if (operators.has(node.operator)) {
        return true;
      }
      operators.add(node.operator);
      compared.set(group, operators);
      return false;
    };
    return {
      ...branches,
      "AssignmentExpression:exit"(node: BinaryExpressionNode) {
        branches["AssignmentExpression:exit"](node);
        if (isIdentifier(node.left)) {
          const binding = bindingOf(context.sourceCode, node.left);
          if (binding) {
            comparisons.delete(binding);
          }
        }
      },
      "BinaryExpression:exit"(node: BinaryExpressionNode) {
        values.binary(node);
        if (node.operator === undefined || !EQUALITY_OPS.has(node.operator)) {
          return;
        }
        const left = read(node.left);
        const right = read(node.right);
        const operand = pathOperand(left, right) ? node.left : undefined;
        const value =
          operand ?? (pathOperand(right, left) ? node.right : undefined);
        if (value && !duplicate(node, value)) {
          context.report({ messageId: "relativeCheck", node });
        }
      },
      "CallExpression:exit"(node: CallExpressionNode) {
        const api = values.call(node);
        const arg = read(node.arguments?.[0]);
        if (api === "isAbsolute" && arg.includes("relative")) {
          context.report({ messageId: "relativeCheck", node });
          return;
        }
        const callee = unwrapExpr(node.callee);
        if (
          !isMemberExpression(callee) ||
          callee.computed === true ||
          !isIdentifier(callee.property)
        ) {
          return;
        }
        const messageId = methodCheck(
          callee.property.name,
          read(callee.object),
          arg
        );
        if (messageId !== undefined) {
          context.report({ messageId, node });
        }
      },
      "ConditionalExpression > .alternate"(node: AstNode) {
        values.conditionalConsequent(node.parent);
        branches["ConditionalExpression > .alternate"](node);
      },
      "ConditionalExpression:exit"(
        node: Parameters<typeof values.conditional>[0]
      ) {
        values.conditional(node);
        branches["ConditionalExpression:exit"](node);
      },
      LogicalExpression(node: BinaryExpressionNode) {
        const { parent } = node;
        if (
          parent?.type === "LogicalExpression" &&
          "operator" in parent &&
          parent.operator === node.operator
        ) {
          groups.set(node, groups.get(parent) ?? parent);
        }
      },
      "MemberExpression:exit": values.member,
      "TemplateLiteral:exit": values.template,
    };
  },
  meta: {
    docs: {
      description:
        "Disallow ad-hoc inline path containment checks outside a centralized path helper.",
    },
    messages: {
      prefixCheck:
        "Avoid ad-hoc `realpath`/`resolve` slash-prefix containment checks; use the repository's centralized path containment helper.",
      relativeCheck:
        "Avoid ad-hoc `relative(...)` containment checks; use the repository's centralized path containment helper.",
    },
    schema: [
      {
        additionalProperties: false,
        properties: {
          allowFiles: { items: { type: "string" }, type: "array" },
        },
        type: "object",
      },
    ],
    type: "problem",
  },
};
