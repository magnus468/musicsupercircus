import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { requireCaller } from "../_shared/requireCaller.ts";
import { sendTemplateEmail } from "../_shared/transactional-email-templates/send-email.ts";
import { canonicalCreatorAlias } from "../_shared/creatorNameAlias.ts";

const SPREADSHEET_ID = "1EZhIQmpQ9-cGEsULqH9zRREwomTYwYkTf2XoBUz3PiI";
const RANGE = "'Verk _ Avräkning'!A4:F2000";
const GATEWAY_URL = "https://connector-gateway.lovable.dev/google_sheets/v4";

const norm = (v: string | undefined) => {
  const t = (v ?? "").trim().replace(/^"+|"+$/g, "").trim();
  return t.length === 0 ? null : t;
};

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

function stimStatus(comment: string | null): "anmäld" | "claimad" | "ej_anmäld" {
  const c = (comment ?? "").toLowerCase();
  if (c.includes("claim")) return "claimad";
  if (c.includes("anmäld") && !c.includes("ej anmäld") && !c.includes("ej_anmäld")) return "anmäld";
  return "ej_anmäld";
}

// Delar upp "A (..) / B (..)" på toppnivå (ignorerar / inuti parenteser)
function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth = Math.max(0, depth - 1);
    // "/", "&", ";" och "," utanför parentes skiljer personer åt
    if ((ch === "/" || ch === "&" || ch === ";" || ch === ",") && depth === 0) { out.push(cur); cur = ""; continue; }
    cur += ch;
  }
  out.push(cur);
  return out.map((p) => p.trim()).filter(Boolean);
}

const numSv = (v: string) => parseFloat(v.replace(",", "."));

// Tolkar "Ed Hargrave (CA_Norden_66,67%_ROW_50%)" -> "Ed Hargrave (CA, 66.67%, row:50%, repr)"
function parseSplitEntry(part: string, defaultRole: "CA" | "E"): string | null {
  const m = part.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  if (!m) return null;
  const name = m[1].trim();
  const inner = m[2];
  // "NOT CONTROLLED" = vi representerar inte denna upphovsperson (ingen repr, inga andelar)
  if (/NOT[_\s]*CONTROLLED/i.test(inner)) {
    const roleM = inner.match(/(CA|C|A|E|AR|SA)/i);
    const role = (roleM?.[1] || defaultRole).toUpperCase();
    return `${name} (${role})`;
  }
  const split = inner.match(
    /(?:^|[_\s])(CA|C|A|E|AR|SA)?[_\s]*(?:Norden[_\s:]*)?(\d+(?:[.,]\d+)?)[.,]?\s*%[_\s,]*ROW[_\s:]*(\d+(?:[.,]\d+)?)[.,]?\s*%/i,
  );
  if (!name || !split) return null;
  const role = (split[1] || defaultRole).toUpperCase();
  return `${name} (${role}, ${numSv(split[2])}%, row:${numSv(split[3])}%, repr)`;
}

// Bygger creators-strängen när arket innehåller split-notation, annars null
// Lagar vanliga skrivfel: saknad "(" före rollkod, saknat skiljetecken efter ")"
function repairSplitText(s: string): string {
  return s
    // Saknad "(" före koden: lägg till både "(" och ")" runt hela koden (en ev. befintlig ")" återanvänds)
    .replace(
      /([^\s(])\s+((?:CA|C|A|E|AR|SA)_(?:Norden[_\s:]*\d+(?:[.,]\d+)?[.,]?\s*%[_\s,]*ROW[_\s:]*\d+(?:[.,]\d+)?[.,]?\s*%|NOT[_\s]*CONTROLLED))\s*\)?/gi,
      "$1 ($2)",
    )
    .replace(/\)\s+(?=[A-ZÅÄÖÉa-zåäöé])/g, "), ")
    .replace(/\s{2,}/g, " ");
}

function buildCreators(rawCreatorsIn: string, rawPublishersIn: string | null): {
  creators: string;
  publishers: string[];
} | null {
  const rawCreators = repairSplitText(rawCreatorsIn);
  const rawPublishers = rawPublishersIn ? repairSplitText(rawPublishersIn) : null;
  const hasSplit = /ROW[_\s:]*\d/i.test(`${rawCreators} ${rawPublishers ?? ""}`);
  if (!hasSplit) return null;

  const entries: string[] = [];
  for (const p of splitTop(rawCreators)) {
    entries.push(parseSplitEntry(p, "CA") ?? p.trim());
  }
  const publishers: string[] = [];
  for (const p of splitTop(rawPublishers ?? "")) {
    const nameOnly = p.replace(/\s*\([^)]*\)\s*$/, "").trim();
    if (!nameOnly) continue;
    publishers.push(nameOnly);
    entries.push(parseSplitEntry(p, "E") ?? `${nameOnly} (E, repr)`);
  }
  return { creators: fixRoundingTotals(entries).join(", "), publishers };
}

// Avrundningsfel (t.ex. 99,99 / 100,01) när flera parter har samma avrundade andel:
// justera en av de dubblerade (ej Music Super Circus) så summan blir exakt 100.
function fixRoundingTotals(entries: string[]): string[] {
  const out = [...entries];
  const patterns = [
    /^([^(]*\(\s*[A-Za-z]{0,3}\s*,\s*)(\d+(?:\.\d+)?)(%)/,
    /^([^(]*\([^)]*row:\s*)(\d+(?:\.\d+)?)(%)/i,
  ];
  for (const rx of patterns) {
    const idx: number[] = [];
    const vals: number[] = [];
    out.forEach((e, i) => {
      const m = e.match(rx);
      if (m) { idx.push(i); vals.push(Math.round(parseFloat(m[2]) * 100)); }
    });
    if (vals.length < 2) continue;
    const diff = vals.reduce((a, b) => a + b, 0) - 10000;
    if (Math.abs(diff) > 30) continue;
    if (diff === 0) {
      // Bara överflödiga decimaler (t.ex. 23,331): avrunda till två decimaler
      vals.forEach((v, j) => {
        const s = v % 100 === 0 ? String(v / 100) : (v / 100).toFixed(2);
        out[idx[j]] = out[idx[j]].replace(rx, `$1${s}$3`);
      });
      continue;
    }
    const cands = vals
      .map((v, k) => k)
      .filter((k) => vals.filter((v) => v === vals[k]).length > 1 && !/music super circus/i.test(out[idx[k]]));
    if (!cands.length) continue;
    const k = diff > 0 ? cands[cands.length - 1] : cands[0];
    vals[k] -= diff;
    vals.forEach((v, j) => {
      const s = v % 100 === 0 ? String(v / 100) : (v / 100).toFixed(2);
      out[idx[j]] = out[idx[j]].replace(rx, `$1${s}$3`);
    });
  }
  return out;
}


Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const denied = await requireCaller(req, corsHeaders);
  if (denied) return denied;

  try {
    const lovableKey = Deno.env.get("LOVABLE_API_KEY");
    const sheetsKey = Deno.env.get("GOOGLE_SHEETS_API_KEY");
    if (!lovableKey || !sheetsKey) throw new Error("Google Sheets-kopplingen saknas");

    const res = await fetch(
      `${GATEWAY_URL}/spreadsheets/${SPREADSHEET_ID}/values/${RANGE}`,
      {
        headers: {
          Authorization: `Bearer ${lovableKey}`,
          "X-Connection-Api-Key": sheetsKey,
        },
      },
    );
    if (!res.ok) {
      const body = await res.text();
      console.error(`Sheets request failed [${res.status}]: ${body}`);
      return new Response(
        JSON.stringify({ ok: false, error: "Kunde inte läsa Google-arket", status: res.status, details: body }),
        { status: res.status, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }
    const { values } = (await res.json()) as { values?: string[][] };
    const rows = values ?? [];

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const existing: Record<string, any>[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error: exErr } = await supabase
        .from("works")
        .select("id, title, project, creators, stim_status, stim_comment, publishing_type, co_publishers, sheet_locked")
        .order("created_at", { ascending: true })
        .range(from, from + 999);
      if (exErr) throw exErr;
      existing.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }
    // Flera verk kan ha samma titel men olika upphovspersoner – indexera som lista
    const byTitle = new Map<string, Record<string, any>[]>();
    for (const w of existing) {
      const k = key(w.title);
      const list = byTitle.get(k);
      if (list) list.push(w);
      else byTitle.set(k, [w]);
    }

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
    const findMatch = (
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


    const toInsert: Record<string, unknown>[] = [];
    const changed: {
      id: string;
      title: string;
      fields: string[];
      diffs: { field: string; from: string; to: string }[];
      patch: Record<string, unknown>;
    }[] = [];
    let skipped = 0;
    // Ett befintligt verk får bara uppdateras av EN arkrad per körning.
    // Annars kan två rader med samma titel skriva över varandra och ge
    // "uppdaterade verk" i rapporten varje dag utan att något faktiskt ändrats.
    const claimed = new Set<string>();
    const hasSplitInfo = (s: string | null | undefined) => /\brepr\b|row:/i.test(s ?? "");
    const cmp = (s: string | null | undefined) =>
      (s ?? "").toLowerCase().replace(/\s+/g, "").replace(/,(?=\d)/g, ".");
    const lockedDiffs: Record<string, unknown>[] = [];

    for (const [rowIdx, row] of rows.entries()) {
      const title = norm(row[2]);
      if (!title || key(title) === "korrigering") { skipped++; continue; }
      const project = norm(row[1]);
      const rawCreators = norm(row[3]) ?? "";
      const rawPublishers = norm(row[5]);
      const comment = norm(row[4]);
      const status = stimStatus(comment);

      const parsed = buildCreators(rawCreators, rawPublishers);
      const creators = parsed?.creators ?? rawCreators;
      const internal = parsed?.publishers.find((p) => /^MSC[EP]$/i.test(p));
      // Music Super Circus Extravaganza som förlag på verket => alltid MSCE.
      const publishingType = /super\s*circus\s*extravaganza/i.test(creators)
        ? "MSCE"
        : internal ? internal.toUpperCase() : null;
      const coPublishers = parsed
        ? parsed.publishers.filter((p) => !/^MSC[EP]$/i.test(p))
        : null;

      const current = findMatch(title, project, creators);
      if (current) {
        if (claimed.has(current.id)) { skipped++; continue; }
        const patch: Record<string, unknown> = {};
        const fields: string[] = [];
        const diffs: { field: string; from: string; to: string }[] = [];
        const track = (
          field: string,
          column: string,
          before: unknown,
          after: unknown,
        ) => {
          patch[column] = after;
          fields.push(field);
          diffs.push({
            field,
            from: before == null || before === "" ? "(tomt)" : String(before),
            to: after == null || after === "" ? "(tomt)" : String(after),
          });
        };
        // Låst verk: andelar rättade i katalogen. Arket får inte skriva över
        // upphovspersoner/förlag förrän arket stämmer med katalogen.
        if (current.sheet_locked) {
          if (cmp(creators) === cmp(current.creators)) {
            patch.sheet_locked = false;
            current.sheet_locked = false;
          } else {
            lockedDiffs.push({
              sheetRow: rowIdx + 4,
              title: current.title,
              project: current.project ?? "",
              sheetCreators: rawCreators,
              sheetPublishers: rawPublishers ?? "",
              catalogCreators: current.creators ?? "",
            });
          }
        }
        // Låset är avvecklat: Verklistan i arket gäller alltid.
        const locked = false;
        if (project && project !== current.project) track("Projekt", "project", current.project, project);
        // Skriv aldrig över en detaljerad upphovspersonslista (med roller/andelar)
        // med en enklare variant utan split-information.
        const creatorsDowngrade = hasSplitInfo(current.creators) && !hasSplitInfo(creators);
        if (!locked && creators && creators !== current.creators && !creatorsDowngrade) {
          track("Upphovspersoner", "creators", current.creators, creators);
        }
        if (status !== current.stim_status) track("STIM-status", "stim_status", current.stim_status, status);
        if (comment && comment !== current.stim_comment) track("STIM-kommentar", "stim_comment", current.stim_comment, comment);
        if (!locked && publishingType && publishingType !== current.publishing_type) {
          track("Förlag", "publishing_type", current.publishing_type, publishingType);
        }
        if (!locked && coPublishers && coPublishers.join(", ") !== (current.co_publishers ?? []).join(", ")) {
          patch.co_publishers = coPublishers;
          fields.push("Medförlag");
          diffs.push({
            field: "Medförlag",
            from: (current.co_publishers ?? []).join(", ") || "(tomt)",
            to: coPublishers.join(", ") || "(tomt)",
          });
        }
        if (fields.length === 0 && patch.sheet_locked === false) {
          await supabase.from("works").update({ sheet_locked: false }).eq("id", current.id);
        }

        if (fields.length > 0) {
          claimed.add(current.id);
          // Uppdatera minnesbilden så att senare rader jämför mot nytt värde
          Object.assign(current, patch);
          changed.push({ id: current.id, title: current.title, fields, diffs, patch });
        } else {
          skipped++;
        }
        continue;
      }

      const newWork = {
        id: "new",
        title,
        project,
        creators,
        stim_status: status,
        stim_comment: comment,
        publishing_type: publishingType ?? "original",
        co_publishers: coPublishers ?? [],
      } as Record<string, any>;
      const list = byTitle.get(key(title));
      if (list) list.push(newWork);
      else byTitle.set(key(title), [newWork]);

      toInsert.push({
        title,
        project,
        creators,
        stim_status: status,
        stim_comment: comment,
        publishing_type: publishingType ?? "original",
        ...(coPublishers && coPublishers.length > 0 ? { co_publishers: coPublishers } : {}),
      });
    }

    let reportOnly = false;
    try { reportOnly = !!(await req.clone().json())?.reportOnly; } catch { /* tom body */ }
    if (reportOnly) {
      return new Response(JSON.stringify({ ok: true, locked: lockedDiffs }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    let inserted = 0;
    for (let i = 0; i < toInsert.length; i += 500) {
      const batch = toInsert.slice(i, i + 500);
      const { error } = await supabase.from("works").insert(batch);
      if (error) throw new Error(`insert batch ${i}: ${error.message}`);
      inserted += batch.length;
    }

    let updated = 0;
    for (const c of changed) {
      const { error } = await supabase.from("works").update(c.patch).eq("id", c.id);
      if (error) {
        console.error(`update ${c.title} misslyckades: ${error.message}`);
        continue;
      }
      updated++;
    }

    const summary = { ok: true, inserted, updated, skipped, lockedPending: lockedDiffs.length, totalRows: rows.length, at: new Date().toISOString() };
    console.log("sync-works-from-sheet:", summary);

    if (inserted > 0 || updated > 0) {
      try {
        await sendTemplateEmail("works-sync-report", "magnus@musicsupercircus.com", {
          templateData: {
            inserted,
            updated,
            skipped,
            totalRows: rows.length,
            syncedAt: new Date().toLocaleString("sv-SE", { timeZone: "Europe/Stockholm" }),
            works: toInsert.slice(0, 200).map((w) => ({
              title: w.title as string,
              project: (w.project as string | null) ?? null,
              creators: (w.creators as string | null) ?? null,
            })),
            updatedWorks: changed.slice(0, 200).map((c) => ({
              title: c.title,
              fields: c.fields.join(", "),
              diffs: c.diffs,
            })),
          },
          idempotencyKey: `works-sync-report-${crypto.randomUUID()}`,
        });
      } catch (mailErr) {
        console.error("rapportmail misslyckades:", mailErr);
      }
    }
    // Sprid IPI/avtalsnummer till verk i bakgrunden (klientkort + STIM-kvitton)
    try {
      const propagate = supabase.functions.invoke("propagate-party-numbers", { body: {} });
      // @ts-expect-error EdgeRuntime finns i edge-miljön
      if (typeof EdgeRuntime !== "undefined" && EdgeRuntime.waitUntil) {
        // @ts-expect-error EdgeRuntime finns i edge-miljön
        EdgeRuntime.waitUntil(propagate);
      } else {
        await propagate;
      }
    } catch (propErr) {
      console.error("propagate-party-numbers misslyckades:", propErr);
    }

    return new Response(JSON.stringify(summary), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("sync error:", e);
    return new Response(JSON.stringify({ ok: false, error: (e as Error).message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
