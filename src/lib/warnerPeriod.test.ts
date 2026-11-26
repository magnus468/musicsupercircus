import { describe, expect, it } from "vitest";
import {
  periodFromFileName,
  periodFromRoyaltyPeriod,
  warnerDistributionKey,
} from "./warnerPeriod";

describe("Warner/Chappell-kvartalsperioder", () => {
  it("ger kvartalsfil egen period (Q3 2026)", () => {
    expect(periodFromFileName("Statement_2026-07-01_2026-09-30.csv")).toEqual({
      year: "2026",
      half: "Q3",
    });
    expect(warnerDistributionKey(periodFromFileName("Statement_2026-07-01_2026-09-30.csv"))).toBe(
      "WC-2026Q3"
    );
  });

  it("känner igen alla fyra kvarten", () => {
    expect(periodFromFileName("Statement_2026-01-01_2026-03-31.csv")).toEqual({
      year: "2026",
      half: "Q1",
    });
    expect(periodFromFileName("Statement_2026-04-01_2026-06-30.csv")).toEqual({
      year: "2026",
      half: "Q2",
    });
    expect(periodFromFileName("Statement_2026-10-01_2026-12-31.csv")).toEqual({
      year: "2026",
      half: "Q4",
    });
  });

  it("behåller halvårsfiler som H1/H2", () => {
    expect(periodFromFileName("Statement_2026-01-01_2026-06-30.csv")).toEqual({
      year: "2026",
      half: "H1",
    });
    expect(periodFromFileName("Statement_2026-07-01_2026-12-31.csv")).toEqual({
      year: "2026",
      half: "H2",
    });
  });

  it("krockar inte kvartal med halvår i samma period", () => {
    const q3 = warnerDistributionKey(periodFromFileName("Statement_2026-07-01_2026-09-30.csv"));
    const h2 = warnerDistributionKey(periodFromFileName("Statement_2026-07-01_2026-12-31.csv"));
    expect(q3).toBe("WC-2026Q3");
    expect(h2).toBe("WC-2026H2");
    expect(q3).not.toBe(h2);
  });

  it("fallback från royalty_period ger halvår", () => {
    expect(periodFromRoyaltyPeriod("202607")).toEqual({ year: "2026", half: "H2" });
    expect(periodFromRoyaltyPeriod("202602")).toEqual({ year: "2026", half: "H1" });
    expect(periodFromRoyaltyPeriod(undefined)).toBeNull();
  });

  it("okänd period får egen nyckel", () => {
    expect(warnerDistributionKey(null)).toBe("WC-okänd");
    expect(periodFromFileName("Statement.csv")).toBeNull();
  });
});
