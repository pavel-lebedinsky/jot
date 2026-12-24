// The named things in a file (functions, classes, headings), read from the
// syntax tree the editor already builds.

import type { SyntaxNode, Tree } from "@lezer/common";

export interface CodeSymbol {
  name: string;
  /** What it is, as shown: "function", "class", "heading"… */
  kind: string;
  /** Where its name starts and ends. */
  from: number;
  to: number;
  /** How far its declaration reaches. */
  end: number;
  /** How many other symbols it is inside; for headings, its level below the first. */
  depth: number;
}

/** A part of the text: a name, and where it is. */
interface Span {
  from: number;
  to: number;
}

type Rule = [kind: string, name: (node: SyntaxNode) => Span | null];

const child =
  (...names: string[]) =>
  (node: SyntaxNode): Span | null => {
    for (const name of names) {
      const found = node.getChild(name);
      if (found) return found;
    }
    return null;
  };

/** Everything before the body, for what is named by its whole heading. */
const before =
  (body: string) =>
  (node: SyntaxNode): Span | null => {
    const found = node.getChild(body);
    return found ? { from: node.from, to: found.from } : null;
  };

/** Only a declaration that has a body, not a mere use of the type. */
const withBody =
  (body: string) =>
  (node: SyntaxNode): Span | null =>
    node.getChild(body) ? child("TypeIdentifier")(node) : null;

const isFunctionValue = (node: SyntaxNode | null | undefined) =>
  node?.name === "ArrowFunction" || node?.name === "FunctionExpression";

const JAVASCRIPT: Record<string, Rule> = {
  ClassDeclaration: ["class", child("VariableDefinition")],
  FunctionDeclaration: ["function", child("VariableDefinition")],
  MethodDeclaration: ["method", child("PropertyDefinition", "PrivatePropertyDefinition")],
  // A class field holding a function is a method in all but name.
  PropertyDeclaration: [
    "method",
    (node) =>
      node.getChild("ArrowFunction") || node.getChild("FunctionExpression")
        ? child("PropertyDefinition", "PrivatePropertyDefinition")(node)
        : null,
  ],
  // `const f = () => …`
  VariableDefinition: [
    "function",
    (node) =>
      node.nextSibling?.name === "Equals" && isFunctionValue(node.nextSibling.nextSibling)
        ? node
        : null,
  ],
  InterfaceDeclaration: ["interface", child("TypeDefinition")],
  TypeAliasDeclaration: ["type", child("TypeDefinition")],
  EnumDeclaration: ["enum", child("TypeDefinition")],
  NamespaceDeclaration: ["namespace", child("VariableDefinition")],
};

const C: Record<string, Rule> = {
  StructSpecifier: ["struct", withBody("FieldDeclarationList")],
  ClassSpecifier: ["class", withBody("FieldDeclarationList")],
  EnumSpecifier: ["enum", withBody("EnumeratorList")],
  NamespaceDefinition: ["namespace", child("Identifier", "NamespaceIdentifier")],
  FunctionDefinition: [
    "function",
    (node) => {
      // The declarator may be wrapped in pointers and references.
      let at: SyntaxNode | null = node.firstChild;
      while (at && at.name !== "FunctionDeclarator") {
        at = at.name.endsWith("Declarator") ? at.lastChild : at.nextSibling;
      }
      return at?.firstChild ?? null;
    },
  ],
};

/** By the name CodeMirror gives the language. */
const RULES: Record<string, Record<string, Rule>> = {
  JavaScript: JAVASCRIPT,
  TypeScript: JAVASCRIPT,
  JSX: JAVASCRIPT,
  TSX: JAVASCRIPT,
  Python: {
    ClassDefinition: ["class", child("VariableName")],
    FunctionDefinition: ["function", child("VariableName")],
  },
  Rust: {
    ModItem: ["module", child("BoundIdentifier")],
    StructItem: ["struct", child("TypeIdentifier")],
    EnumItem: ["enum", child("TypeIdentifier")],
    TraitItem: ["trait", child("TypeIdentifier")],
    TypeItem: ["type", child("TypeIdentifier")],
    ImplItem: ["impl", before("DeclarationList")],
    FunctionItem: ["function", child("BoundIdentifier")],
    ConstItem: ["constant", child("BoundIdentifier")],
    MacroDefinition: ["macro", child("Identifier")],
  },
  Go: {
    TypeSpec: ["type", child("DefName")],
    FunctionDecl: ["function", child("DefName")],
    MethodDecl: ["method", child("FieldName")],
  },
  Java: {
    ClassDeclaration: ["class", child("Definition")],
    InterfaceDeclaration: ["interface", child("Definition")],
    EnumDeclaration: ["enum", child("Definition")],
    RecordDeclaration: ["record", child("Definition")],
    ConstructorDeclaration: ["constructor", child("Definition")],
    MethodDeclaration: ["method", child("Definition")],
  },
  C,
  "C++": C,
  PHP: {
    ClassDeclaration: ["class", child("Name")],
    InterfaceDeclaration: ["interface", child("Name")],
    TraitDeclaration: ["trait", child("Name")],
    MethodDeclaration: ["method", child("Name")],
    FunctionDefinition: ["function", child("Name")],
  },
  CSS: {
    RuleSet: ["rule", before("Block")],
    MediaStatement: ["media", before("Block")],
    KeyframesStatement: ["keyframes", before("KeyframeList")],
  },
};

export function hasSymbols(language: string): boolean {
  return language === "Markdown" || language in RULES;
}

/** The symbols of `tree` in the order they appear; `read` gives its text. */
export function symbolsOf(
  tree: Tree,
  read: (from: number, to: number) => string,
  language: string,
): CodeSymbol[] {
  const rules = RULES[language];
  const found: CodeSymbol[] = [];
  /** Where each symbol being walked through ends. */
  const open: number[] = [];
  tree.iterate({
    enter(node) {
      if (language === "Markdown") {
        const heading = /^(?:ATX|Setext)Heading(\d)$/.exec(node.name);
        if (heading) {
          const [line = ""] = read(node.from, node.to).split("\n");
          const name = line.replace(/^\s*#+\s*|\s+#+\s*$/g, "").trim();
          const from = node.from + Math.max(0, line.indexOf(name));
          if (name) {
            const depth = Number(heading[1]) - 1;
            found.push({
              name,
              kind: "heading",
              from,
              to: from + name.length,
              end: node.to,
              depth,
            });
          }
        }
        return;
      }
      const rule = rules?.[node.name];
      if (!rule) return;
      const span = rule[1](node.node);
      if (!span) return;
      const name = read(span.from, span.to).replace(/\s+/g, " ").trim();
      if (!name) return;
      while (open.length > 0 && (open.at(-1) ?? 0) <= node.from) open.pop();
      // `const f = …` is as long as its value, not as its name.
      const end =
        node.name === "VariableDefinition"
          ? (node.node.nextSibling?.nextSibling?.to ?? node.to)
          : node.to;
      found.push({
        name,
        kind: rule[0],
        from: span.from,
        to: span.from + read(span.from, span.to).trimEnd().length,
        end,
        depth: open.length,
      });
      open.push(end);
    },
  });
  return found;
}

/** The index of the innermost symbol around `pos`, or of the last one before it. */
export function symbolAt(symbols: readonly CodeSymbol[], pos: number): number {
  let inside = -1;
  let before = -1;
  symbols.forEach((symbol, index) => {
    if (symbol.from > pos) return;
    before = index;
    if (symbol.kind !== "heading" && symbol.end >= pos) inside = index;
  });
  return Math.max(0, inside >= 0 ? inside : before);
}
