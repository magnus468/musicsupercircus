import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useLayoutEffect, useRef } from "react";
import { captureReviewRemovalPosition } from "@/lib/reviewRemovalPosition";

/** Ärenden som manuellt tagits bort från Granska verk – visas aldrig igen. */
export const useReviewDismissals = () => {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["review_dismissals"],
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const all: { section: string; item_key: string }[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await (supabase as any)
          .from("review_dismissals").select("section, item_key").range(from, from + 999);
        if (error) throw error;
        all.push(...(data ?? []));
        if (!data || data.length < 1000) break;
      }
      return new Set(all.map((d) => `${d.section}:${d.item_key}`));
    },
  });
  const set = data ?? new Set<string>();
  const restorePosition = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    restorePosition.current?.();
    restorePosition.current = null;
  }, [data]);
  const isDismissed = (section: string, key: string) => set.has(`${section}:${key}`);
  const dismiss = async (section: string, key: string, confirmation = "Ta bort från granskningslistan? Ärendet visas inte igen."): Promise<boolean> => {
    if (!confirm(confirmation)) return false;
    await qc.cancelQueries({ queryKey: ["review_dismissals"] });
    restorePosition.current = captureReviewRemovalPosition();
    const item = `${section}:${key}`;
    qc.setQueryData<Set<string>>(["review_dismissals"], (current) => new Set(current).add(item));
    try {
      const { data: u, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      const { error } = await (supabase as any).from("review_dismissals")
        .upsert({ section, item_key: key, dismissed_by: u.user?.id ?? null }, { onConflict: "section,item_key" });
      if (error) throw error;
    } catch {
      restorePosition.current = captureReviewRemovalPosition();
      qc.setQueryData<Set<string>>(["review_dismissals"], (current) => {
        const restored = new Set(current);
        restored.delete(item);
        return restored;
      });
      void qc.invalidateQueries({ queryKey: ["review_dismissals"] });
      toast.error("Kunde inte ta bort från listan");
      return false;
    }
    toast.success("Borttagen från granskningslistan");
    return true;
  };
  return { isDismissed, dismiss, isLoading };
};
