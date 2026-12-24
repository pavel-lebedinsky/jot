import { beforeEach, describe, expect, it } from "vitest";

import { TabList } from "./tabs";

describe("TabList", () => {
  let tabs: TabList;

  beforeEach(() => {
    let next = 0;
    tabs = new TabList(() => `t${++next}`);
  });

  const ids = () => tabs.all.map((tab) => tab.id);

  it("activates the first tab added", () => {
    tabs.add({ path: null, dirty: false });
    tabs.add({ path: null, dirty: false });
    expect(ids()).toEqual(["t1", "t2"]);
    expect(tabs.activeId).toBe("t1");
  });

  it("keeps explicit ids and rejects duplicates", () => {
    tabs.add({ id: "restored", path: "/a", dirty: true });
    expect(tabs.get("restored")).toEqual({
      id: "restored",
      path: "/a",
      dirty: true,
      diskModified: null,
      deleted: false,
      version: null,
      markdownMode: "source",
      format: { encoding: "UTF-8", bom: false },
    });
    expect(() => tabs.add({ id: "restored", path: null, dirty: false })).toThrow(/duplicate/);
  });

  it("activates the right neighbour when the active tab closes", () => {
    ["a", "b", "c"].forEach((id) => tabs.add({ id, path: null, dirty: false }));
    tabs.activate("b");
    expect(tabs.remove("b")).toBe("c");
    expect(tabs.remove("c")).toBe("a");
    expect(tabs.remove("a")).toBeNull();
  });

  it("keeps the active tab when another one closes", () => {
    ["a", "b"].forEach((id) => tabs.add({ id, path: null, dirty: false }));
    tabs.activate("b");
    expect(tabs.remove("a")).toBe("b");
  });

  it("finds tabs by path and updates them", () => {
    const tab = tabs.add({ path: null, dirty: true });
    tabs.update(tab.id, { path: "/x.txt", dirty: false });
    expect(tabs.findByPath("/x.txt")?.id).toBe(tab.id);
    expect(tabs.get(tab.id)?.dirty).toBe(false);
  });

  it("cycles through neighbours of the active tab", () => {
    ["a", "b", "c"].forEach((id) => tabs.add({ id, path: null, dirty: false }));
    expect(tabs.neighbourOfActive(1)).toBe("b");
    expect(tabs.neighbourOfActive(-1)).toBe("c");
    tabs.activate("c");
    expect(tabs.neighbourOfActive(1)).toBe("a");
  });

  it("throws on unknown ids", () => {
    expect(() => tabs.activate("nope")).toThrow(/unknown/);
    expect(() => tabs.remove("nope")).toThrow(/unknown/);
  });
});
