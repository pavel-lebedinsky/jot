import { ensureSyntaxTree, LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { hasSymbols, symbolAt, symbolsOf } from "./symbols";

/** The symbols of `text` as a file called `fileName`, as "depth kind name". */
async function symbols(fileName: string, text: string): Promise<string[]> {
  const description = LanguageDescription.matchFilename(languages, fileName)!;
  const state = EditorState.create({ doc: text, extensions: [await description.load()] });
  const tree = ensureSyntaxTree(state, state.doc.length, 5000)!;
  return symbolsOf(tree, (from, to) => state.sliceDoc(from, to), description.name).map(
    (s) => `${s.depth} ${s.kind} ${s.name}`,
  );
}

const CASES: [string, string, string[]][] = [
  [
    "a.md",
    "# One\n\ntext\n\n## Two `code` ##\n\nSetext\n===\n",
    ["0 heading One", "1 heading Two `code`", "0 heading Setext"],
  ],
  [
    "a.ts",
    "class A { m(x: number) {} #p() {} f = () => 1; n = 2 }\nfunction f() { function inner() {} }\n" +
      "const g = () => {}, h = function () {}, i = 1;\ninterface I { a(): void }\ntype T = number;\n" +
      "enum E { X }\nexport default function () {}\n",
    [
      "0 class A",
      "1 method m",
      "1 method #p",
      "1 method f",
      "0 function f",
      "1 function inner",
      "0 function g",
      "0 function h",
      "0 interface I",
      "0 type T",
      "0 enum E",
    ],
  ],
  [
    "a.py",
    "class A:\n    def m(self):\n        pass\n@dec\nasync def f():\n    pass\n",
    ["0 class A", "1 function m", "0 function f"],
  ],
  [
    "a.rs",
    "mod m { pub struct S; }\nimpl<T> Show for S<T> { fn b() {} }\nconst C: u8 = 0;\nfn f() {}\n",
    [
      "0 module m",
      "1 struct S",
      "0 impl impl<T> Show for S<T>",
      "1 function b",
      "0 constant C",
      "0 function f",
    ],
  ],
  [
    "a.go",
    "package p\ntype S struct { a int }\nfunc f() {}\nfunc (s *S) M() {}\n",
    ["0 type S", "0 function f", "0 method M"],
  ],
  [
    "A.java",
    "class A { A() {} void m(int x) {} record R(int a) {} }\n",
    ["0 class A", "1 constructor A", "1 method m", "1 record R"],
  ],
  [
    "a.cpp",
    "struct S { void m() {} };\nnamespace n { int f(int x) { return x; } }\n" +
      "int *S::g() { return 0; }\nstruct S x;\n",
    ["0 struct S", "1 function m", "0 namespace n", "1 function f", "0 function S::g"],
  ],
  [
    "a.php",
    "<?php class A { function m() {} } function f() {} trait T {}\n",
    ["0 class A", "1 method m", "0 function f", "0 trait T"],
  ],
  [
    "a.css",
    "a:hover, .b { color: red }\n@media print { p { x: y } }\n",
    ["0 rule a:hover, .b", "0 media @media print", "1 rule p"],
  ],
];

describe("symbols", () => {
  it.each(CASES)("reads %s", async (fileName, text, expected) => {
    await expect(symbols(fileName, text)).resolves.toEqual(expected);
  });

  it("are not offered for languages without a tree", () => {
    expect(hasSymbols("Shell")).toBe(false);
    expect(hasSymbols("Markdown")).toBe(true);
  });

  it("start at the one around the cursor", () => {
    const at = (from: number, end: number) => ({
      name: "x",
      kind: "function",
      from,
      to: from + 1,
      end,
      depth: 0,
    });
    const list = [at(0, 100), at(10, 20), at(200, 210)];
    expect([5, 15, 50, 150, 205].map((pos) => symbolAt(list, pos))).toEqual([0, 1, 0, 1, 2]);
  });
});
