import { describe, expect, it } from "vitest";
import { findSheetWorkMatch } from "../../supabase/functions/sync-works-from-sheet/workMatching";

const work = (id: string, creators: string, project = "Project") => ({ id, title: "Title", project, creators });
const match = (works: ReturnType<typeof work>[], creators: string, project = "Project") =>
  findSheetWorkMatch(new Map([["title", works]]), "Title", project, creators);

describe("sheet work identity", () => {
  it("fills in a unique unknown-creator work without creating a duplicate", () => {
    const unknown = work("unknown", "(Okänd)");
    expect(match([unknown], "Adam Nordén (CA, 66.67%, row:50%, repr)")).toBe(unknown);
  });
  it("does not overwrite known creators merely because title and project match", () => {
    expect(match([work("grip", "Vittorio Grip (CA)")], "Ekstrand (CA), Sevedag (CA)")).toBeNull();
    expect(match([work("hagstrand", "Hagstrand (CA)")], "Johansson (CA)")).toBeNull();
  });
  it("does not choose an unknown placeholder when multiple same-project works exist", () => {
    expect(match([work("unknown", "(Okänd)"), work("known", "Vittorio Grip (CA)")], "Adam Nordén (CA)")).toBeNull();
  });
  it("does not fill an unknown work on title alone or a different project", () => {
    expect(match([work("unknown", "(Okänd)", "Other project")], "Adam Nordén (CA)")).toBeNull();
    expect(match([work("unknown", "(Okänd)", "")], "Adam Nordén (CA)", "")).toBeNull();
  });
  it("matches the populated work on repeated syncs and retains confirmed name aliases", () => {
    const populated = work("same", "Adam Nordén (CA)");
    expect(match([populated], "Adam Nordén (CA, 66.67%)")).toBe(populated);
    const renamed = work("renamed", "Johan Hugo Harrysson (CA)");
    expect(match([renamed], "Harry Harrysson (CA)")).toBe(renamed);
  });
});