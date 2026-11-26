// Periodberäkning för Warner/Chappell-avräkningar.
// Kvartalsfiler (t.ex. 2026-07-01_2026-09-30) får egen nyckel WC-2026Q3 så att
// flera avräkningar inom samma halvår inte krockar. Halvårsfiler behåller H1/H2.

export type WarnerPeriod = { year: string; half: string };

export const periodFromFileName = (fileName: string): WarnerPeriod | null => {
  const m = fileName.match(/(\d{4})-(\d{2})-\d{2}(?:_(\d{4})-(\d{2})-\d{2})?/);
  if (!m) return null;
  const startMonth = Number(m[2]);
  if (m[3] && m[4]) {
    const span = (Number(m[3]) - Number(m[1])) * 12 + Number(m[4]) - startMonth + 1;
    if (span <= 3) return { year: m[1], half: `Q${Math.ceil(startMonth / 3)}` };
  }
  return { year: m[1], half: startMonth <= 6 ? "H1" : "H2" };
};

export const periodFromRoyaltyPeriod = (raw: string | undefined): WarnerPeriod | null => {
  const m = String(raw ?? "").match(/^(\d{4})(\d{2})/);
  if (!m) return null;
  return { year: m[1], half: Number(m[2]) <= 6 ? "H1" : "H2" };
};

// Avräkningsnyckel: WC-2026Q3, WC-2026H1 osv. Varje avräkning får sin egen nyckel.
export const warnerDistributionKey = (period: WarnerPeriod | null): string =>
  period ? `WC-${period.year}${period.half}` : "WC-okänd";
