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
      pane: 0,
      linkedTo: null,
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

describe("TabList with two panes", () => {
  let tabs: TabList;

  beforeEach(() => {
    let next = 0;
    tabs = new TabList(() => `t${++next}`);
    for (const path of ["/a", "/b", "/c"]) tabs.add({ path, dirty: false });
  });

  const panes = () => [tabs.in(0).map((t) => t.id), tabs.in(1).map((t) => t.id)];

  it("moves a tab across and follows it, leaving a neighbour active behind", () => {
    tabs.moveToPane("t1", 1);
    expect(panes()).toEqual([["t2", "t3"], ["t1"]]);
    expect([tabs.split, tabs.focusedPane, tabs.activeId]).toEqual([true, 1, "t1"]);
    expect(tabs.activeIn(0)).toBe("t2");
    tabs.activate("t3");
    expect([tabs.focusedPane, tabs.activeIn(1)]).toEqual([0, "t1"]);
  });

  it("adds to the focused pane and cycles inside it", () => {
    tabs.moveToPane("t3", 1);
    tabs.add({ path: "/d", dirty: false });
    expect(panes()).toEqual([
      ["t1", "t2"],
      ["t3", "t4"],
    ]);
    expect(tabs.neighbourOfActive(1)).toBe("t4");
    expect(tabs.neighbourOfActive(2)).toBe("t3");
  });

  it("closes a pane with its last tab, whichever side it was", () => {
    tabs.moveToPane("t3", 1);
    expect(tabs.remove("t3")).toBe("t1");
    expect([tabs.split, tabs.focusedPane]).toEqual([false, 0]);

    tabs.moveToPane("t2", 1);
    tabs.remove("t1");
    expect(panes()).toEqual([["t2"], []]);
    expect([tabs.focusedPane, tabs.activeId, tabs.activeIn(1)]).toEqual([0, "t2", null]);
  });

  it("places a tab before another, in its own pane or the other", () => {
    tabs.place("t3", 0, "t1");
    expect(panes()).toEqual([["t3", "t1", "t2"], []]);
    expect(tabs.activeId).toBe("t3");
    tabs.moveToPane("t1", 1);
    tabs.place("t2", 1, "t1");
    expect(panes()).toEqual([["t3"], ["t2", "t1"]]);
    expect([tabs.focusedPane, tabs.activeId, tabs.activeIn(0)]).toEqual([1, "t2", "t3"]);
    tabs.place("t2", 1, "t2");
    tabs.place("t2", 1, null);
    expect(panes()).toEqual([["t3"], ["t1", "t2"]]);
  });

  it("keeps two views of a document in step until one closes", () => {
    tabs.add({ id: "twin", path: "/a", dirty: false, pane: 1 });
    tabs.link("twin", "t1");
    tabs.update("twin", { dirty: true, path: "/z", markdownMode: "preview" });
    expect(tabs.get("t1")).toMatchObject({ dirty: true, path: "/z", markdownMode: "source" });
    expect(tabs.twinOf("t1")?.id).toBe("twin");
    expect(tabs.findByPath("/z")?.id).toBe("t1");
    tabs.activate("twin");
    expect(tabs.findByPath("/z")?.id).toBe("twin");
    tabs.remove("t1");
    expect(tabs.get("twin")?.linkedTo).toBeNull();
  });

  it("stays a plain list when the only tab is moved", () => {
    tabs.remove("t2");
    tabs.remove("t3");
    tabs.moveToPane("t1", 1);
    expect(panes()).toEqual([["t1"], []]);
    expect(tabs.activeId).toBe("t1");
  });
});
