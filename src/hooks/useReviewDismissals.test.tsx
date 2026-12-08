import { act, renderHook, waitFor, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useReviewDismissals } from "./useReviewDismissals";

const { upsert, getUser, success, error } = vi.hoisted(() => ({
  upsert: vi.fn(), getUser: vi.fn(), success: vi.fn(), error: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  auth: { getUser }, from: () => ({ upsert, select: () => ({ range: async () => ({ data: [], error: null }) }) }),
} }));
vi.mock("sonner", () => ({ toast: { success, error } }));
vi.mock("@/lib/reviewRemovalPosition", () => ({ captureReviewRemovalPosition: () => () => {} }));
const clients: QueryClient[] = [];
function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  client.setQueryData(["review_dismissals"], new Set(["issues:keep"]));
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => useReviewDismissals(), { wrapper });
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("confirm", vi.fn(() => true));
  getUser.mockResolvedValue({ data: { user: { id: "staff" } }, error: null });
  upsert.mockResolvedValue({ error: null });
});
afterEach(() => { cleanup(); clients.splice(0).forEach((c) => c.clear()); vi.unstubAllGlobals(); });

it("confirms only once and announces success only after saving", async () => {
  let finish: (value: unknown) => void;
  upsert.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  const { result } = setup();
  let saving: Promise<boolean>;
  act(() => { saving = result.current.dismiss("unmatched_settlements", "Title", "Specific confirmation"); });
  await waitFor(() => expect(upsert).toHaveBeenCalledTimes(1));
  expect(confirm).toHaveBeenCalledExactlyOnceWith("Specific confirmation");
  expect(success).not.toHaveBeenCalled();
  await act(async () => { finish({ error: null }); expect(await saving).toBe(true); });
  expect(success).toHaveBeenCalledTimes(1);
  expect(result.current.isDismissed("unmatched_settlements", "Title")).toBe(true);
});

it("does not save, remove or announce success when cancelled", async () => {
  vi.mocked(confirm).mockReturnValue(false);
  const { result } = setup();
  await act(async () => { expect(await result.current.dismiss("unmatched_settlements", "Title")).toBe(false); });
  expect(upsert).not.toHaveBeenCalled();
  expect(success).not.toHaveBeenCalled();
  expect(result.current.isDismissed("unmatched_settlements", "Title")).toBe(false);
});

it.each(["returned error", "network exception"])("restores the item without a success notification on %s", async (failure) => {
  if (failure === "returned error") upsert.mockResolvedValue({ error: new Error("Save failed") });
  else upsert.mockRejectedValue(new Error("Network failed"));
  const { result } = setup();
  await act(async () => { expect(await result.current.dismiss("unmatched_settlements", "Title")).toBe(false); });
  expect(result.current.isDismissed("unmatched_settlements", "Title")).toBe(false);
  expect(success).not.toHaveBeenCalled();
  expect(error).toHaveBeenCalledExactlyOnceWith("Kunde inte ta bort från listan");
});