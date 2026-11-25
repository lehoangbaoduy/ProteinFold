// Text formats from the design handoff (README §Components). PFOLD-DOM-014.
import { describe, expect, it } from "vitest";

import { contactsText, fmtDuration, fmtElapsed, fmtEvalTick, fmtInt, fmtSeconds, residueStats } from "./format";

describe("format", () => {
  it("formats integers with thousands separators", () => {
    expect(fmtInt(5000)).toBe("5,000");
    expect(fmtInt(120000)).toBe("120,000");
    expect(fmtInt(3022.4)).toBe("3,022");
  });

  it.each([
    [0.4, "under 1 s"],
    [12.4, "≈ 12 s"],
    [59.4, "≈ 59 s"],
    [100, "≈ 2 min"],
  ])("estimates %d s as %s", (s, text) => {
    expect(fmtDuration(s)).toBe(text);
  });

  it("formats elapsed time by status", () => {
    expect(fmtSeconds(2.94)).toBe("2.9 s");
    expect(fmtElapsed("running", 2.94)).toBe("2.9 s");
    expect(fmtElapsed("finished", 2.94)).toBe("Done in 2.9 s");
    expect(fmtElapsed("nofold", 2.94)).toBe("Done in 2.9 s");
    expect(fmtElapsed("cancelled", 2.1)).toBe("Stopped at 2.1 s");
  });

  it.each([
    [0, "0"],
    [999, "999"],
    [2500, "2.5k"],
    [5000, "5k"],
    [120000, "120k"],
  ])("labels %d evaluations as %s", (x, label) => {
    expect(fmtEvalTick(x)).toBe(label);
  });

  it("writes the contacts line", () => {
    expect(contactsText(9, "finished")).toBe("9 H–H contacts");
    expect(contactsText(1, "running")).toBe("1 H–H contact");
    expect(contactsText(0, "finished")).toBe("0 H–H contacts");
    expect(contactsText(null, "nofold")).toBe("No valid fold found");
    expect(contactsText(null, "error")).toBe("No result");
    expect(contactsText(null, "running")).toBe("No valid fold yet");
  });

  it("describes the typed sequence", () => {
    expect(residueStats("")).toBe("n = 0");
    expect(residueStats("  ")).toBe("n = 0");
    expect(residueStats("hphp phh")).toBe("n = 7 · 4 H · 3 P");
    expect(residueStats("HPX PH")).toBe("5 characters");
  });
});

describe("review run 38: format edge cases", () => {
  it("rounds durations into the right unit and pluralises characters", () => {
    expect(fmtDuration(59.6)).toBe("≈ 1 min");
    expect(residueStats("X")).toBe("1 character");
  });
});
