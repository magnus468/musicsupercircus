import { canonicalCreatorAlias } from "../_shared/creatorNameAlias.ts";

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

const STOP_WORDS = [
  "music", "super", "circus", "extravaganza", "extravagnza", "publishing",
  "repr", "row", "norden", "controlled", "not", "okänd", "okand",
];

// Namnord (efternamn/förnamn) ur creators-strängen, exkl. förlag/roller/andelar.
// Parenteser tas bort på hela strängen först – annars läcker t.ex. "row:50%"
// in som ett "namn" och gör att alla verk matchar varandra.
const nameWords = (creators: string | null): Set<string> => {
  const out = new Set<string>();
  const withoutParens = (creators ?? "").replace(/\([^)]*\)?/g, " ");
  for (const part of withoutParens.split(/[,/&]/)) {
    for (const w of canonicalCreatorAlias(part).trim().split(/\s+/)) {
      const t = w.toLowerCase().replace(/[^a-zåäöéèüæø]/g, "");
      if (t.length > 2 && !STOP_WORDS.includes(t)) out.add(t);
    }
  }
  return out;
};

const overlapCount = (a: Set<string>, b: Set<string>) => {
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n;
};

const overlaps = (a: Set<string>, b: Set<string>) => overlapCount(a, b) > 0;

// Väljer kandidaten med flest gemensamma namnord. Vid lika resultat väljs
// alltid samma verk (äldsta id) så att synken inte pendlar mellan två verk
// och rapporterar falska ändringar dag efter dag.
const bestByCreators = (
  candidates: Record<string, any>[],
  words: Set<string>,
): Record<string, any> | null => {
  const scored = candidates
    .map((c) => ({ c, score: overlapCount(words, nameWords(c.creators)) }))
    .filter((s) => s.score > 0)
    .sort((a, b) =>
      b.score - a.score || String(a.c.id).localeCompare(String(b.c.id))
    );
  return scored[0]?.c ?? null;
};

// Matchar en arkrad mot befintligt verk: projekt först, annars gemensamma upphovspersoner.
// Ingen match => nytt verk (skriver ALDRIG över ett verk med andra upphovspersoner).
export const findSheetWorkMatch = (
  byTitle: Map<string, Record<string, any>[]>,
  title: string,
  project: string | null,
  creators: string,
): Record<string, any> | null => {
  const candidates = byTitle.get(key(title)) ?? [];
  if (candidates.length === 0) return null;
  const words = nameWords(creators);
  // Saknas namn helt (t.ex. "(Okänd)") kan vi inte jämföra upphovspersoner –
  // matcha då på titel + projekt så att raden inte läggs in som nytt verk varje dag.
  if (words.size === 0) {
    const same = candidates.filter(
      (c) => key(c.project ?? "") === key(project ?? ""),
    );
    if (same.length >= 1) return same[0];
    return candidates.length === 1 ? candidates[0] : null;
  }
  if (project) {
    const byProject = candidates.filter(
      (c) => c.project && key(c.project) === key(project),
    );
    // Samma titel + projekt räcker inte: upphovspersonerna måste också överlappa,
    // annars är det ett annat verk (t.ex. två olika "Top Dog" i Top Dog S2).
    const hit = bestByCreators(byProject, words);
    if (hit) return hit;
    // Only an unambiguous placeholder may acquire its first known creators.
    // Never treat replacement of known creators as a correction on title/project alone.
    if (byProject.length === 1 && nameWords(byProject[0].creators).size === 0) {
      return byProject[0];
    }
  }
  const byCreator = candidates.filter((c) => overlaps(words, nameWords(c.creators)));
  if (byCreator.length === 1) return byCreator[0];
  if (byCreator.length > 1) {
    const sameProject = byCreator.filter(
      (c) => !c.project || !project || key(c.project) === key(project),
    );
    return bestByCreators(sameProject.length > 0 ? sameProject : byCreator, words);
  }
  return null;
};
