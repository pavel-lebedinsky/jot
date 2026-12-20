import { describe, expect, it } from "vitest";

import { isUnder, relativeTo } from "./repopath";

describe("relativeTo", () => {
  it("spells paths inside the repository as Git does", () => {
    expect(relativeTo("/p/repo", "/p/repo/src/a.ts")).toBe("src/a.ts");
    expect(relativeTo("/p/repo/", "/p/repo/a")).toBe("a");
    expect(relativeTo("/p/repo", "/p/repo/src/")).toBe("src");
  });

  it("gives the root itself as an empty path", () => {
    expect(relativeTo("/p/repo", "/p/repo")).toBe("");
    expect(relativeTo("/p/repo", "/p/repo/")).toBe("");
  });

  it("leaves out paths outside the repository, including look-alike neighbours", () => {
    expect(relativeTo("/p/repo", "/p/repository/a")).toBeNull();
    expect(relativeTo("/p/repo", "/p")).toBeNull();
    expect(relativeTo("/p/repo", "/other/a")).toBeNull();
  });

  it("understands Windows paths, whatever their separators and case", () => {
    expect(relativeTo("C:\\work\\repo", "C:\\work\\repo\\src\\a.ts")).toBe("src/a.ts");
    expect(relativeTo("C:\\work\\repo", "c:\\Work\\Repo\\Src\\A.ts")).toBe("Src/A.ts");
    expect(relativeTo("C:\\work\\repo", "C:/work/repo/a")).toBe("a");
    expect(relativeTo("C:\\work\\repo", "C:\\work\\repo")).toBe("");
    expect(relativeTo("C:\\work\\repo", "D:\\work\\repo\\a")).toBeNull();
    expect(relativeTo("\\\\server\\share\\repo", "\\\\server\\share\\repo\\a")).toBe("a");
  });

  it("keeps case on other systems, where it matters", () => {
    expect(relativeTo("/p/repo", "/p/Repo/a")).toBeNull();
  });
});

describe("isUnder", () => {
  it("matches the path itself and what is inside it", () => {
    expect(isUnder("src/a.ts", "src")).toBe(true);
    expect(isUnder("src", "src")).toBe(true);
    expect(isUnder("srcx/a.ts", "src")).toBe(false);
  });

  it("treats the empty prefix as the whole repository", () => {
    expect(isUnder("anything/at/all", "")).toBe(true);
  });
});
