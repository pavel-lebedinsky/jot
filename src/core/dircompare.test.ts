import { describe, expect, it } from "vitest";

import { describeFile, shortNames } from "./dircompare";

const names = ["a", "b", "c"];
const describeGroups = (groups: (number | null)[]) =>
  describeFile({ path: "f", groups }, names.slice(0, groups.length));

describe("describeFile", () => {
  it("describes two folders", () => {
    expect(describeGroups([0, 0])).toEqual({ status: "identical", label: "Identical" });
    expect(describeGroups([0, 1])).toEqual({ status: "different", label: "Different" });
    expect(describeGroups([0, null])).toEqual({ status: "missing", label: "Only in a" });
    expect(describeGroups([null, 0])).toEqual({ status: "missing", label: "Only in b" });
  });

  it("says which of three folders differs", () => {
    expect(describeGroups([0, 0, 0]).label).toBe("Identical");
    expect(describeGroups([0, 0, 1]).label).toBe("c differs");
    expect(describeGroups([0, 1, 1]).label).toBe("a differs");
    expect(describeGroups([0, 1, 0]).label).toBe("b differs");
    expect(describeGroups([0, 1, 2]).label).toBe("All different");
  });

  it("describes files missing from some of three folders", () => {
    expect(describeGroups([0, null, null]).label).toBe("Only in a");
    expect(describeGroups([0, 0, null]).label).toBe("Missing in c");
    expect(describeGroups([null, 0, 1])).toEqual({
      status: "missing",
      label: "Missing in a (others differ)",
    });
  });
});

describe("shortNames", () => {
  it("uses folder names, adding parents until they are distinct", () => {
    expect(shortNames(["/x/left", "/y/right/"])).toEqual(["left", "right"]);
    expect(shortNames(["/x/src", "/y/src"])).toEqual(["x/src", "y/src"]);
    expect(shortNames(["/src", "/src"])).toEqual(["src", "src"]);
  });
});
