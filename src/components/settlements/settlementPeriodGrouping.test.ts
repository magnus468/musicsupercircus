import { describe, expect, it } from "vitest";
import { payoutChronoValue } from "./settlementPeriodGrouping";

// Warneys nycklar sätts ihop i warnerPeriod.ts: WC-2026Q3, WC-2026H1 osv.
describe("kronologisk sortering av Warner-avräkningar", () => {
  it("kvartal får sitt slutmånadsvärde", () => {
    expect(payoutChronoValue("Warner/Chappell Q1 2026", "WC-2026Q1")).toBe(3000);
    expect(payoutChronoValue("Warner/Chappell Q2 2026", "WC-2026Q2")).toBe(6000);
    expect(payoutChronoValue("Warner/Chappell Q3 2026", "WC-2026Q3")).toBe(9000);
    expect(payoutChronoValue("Warner/Chappell Q4 2026", "WC-2026Q4")).toBe(12000);
  });

  it("Q3 2026 ligger före H1 2026 och efter H2 2026", () => {
    const q3 = payoutChronoValue("Warner/Chappell Q3 2026", "WC-2026Q3");
    const h1 = payoutChronoValue("Warner/Chappell H1 2026", "WC-2026H1");
    const h2 = payoutChronoValue("Warner/Chappell H2 2026", "WC-2026H2");
    expect(q3).toBeGreaterThan(h1);
    expect(q3).toBeLessThan(h2);
  });

  it("Q3 2026 sorterar högst upp bland de verkliga 2026-avräkningarna", () => {
    // Sidan grupperar först på år (nyckelns fyra siffror), sedan kronologiskt inom året.
    const periods = [
      { label: "Warner/Chappell H1 2026", key: "WC-2026H1" },
      { label: "Warner/Chappell Q3 2026", key: "WC-2026Q3" },
      { label: "Warner/Chappell H1 2025", key: "WC-2025H1" },
      { label: "Warner/Chappell H2 2025", key: "WC-2025H2" },
    ];
    const byYear = new Map<string, typeof periods>();
    for (const p of periods) {
      const year = p.key.slice(3, 7);
      byYear.set(year, [...(byYear.get(year) ?? []), p]);
    }
    const years = [...byYear.keys()].sort((a, b) => b.localeCompare(a));
    const sorted = years.flatMap((year) =>
      [...(byYear.get(year) ?? [])].sort(
        (a, b) =>
          payoutChronoValue(b.label, b.key) - payoutChronoValue(a.label, a.key) ||
          b.key.localeCompare(a.key)
      )
    );
    expect(sorted.map((p) => p.key)).toEqual([
      "WC-2026Q3",
      "WC-2026H1",
      "WC-2025H2",
      "WC-2025H1",
    ]);
  });

  it("okänd nyckel hamnar sist, inte i mitten", () => {
    expect(payoutChronoValue("Warner/Chappell", "WC-okänd")).toBe(0);
  });
});
