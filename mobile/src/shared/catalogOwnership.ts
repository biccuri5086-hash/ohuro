import type { SupabaseClient } from "@supabase/supabase-js";
import { catalog, type CatalogData } from "../../../src/lib/game/catalog-preview";

export async function readCatalogOwnership(supabase: SupabaseClient, userId: string): Promise<CatalogData> {
  const ids = catalog.flatMap((entry) => entry.itemId ? [entry.itemId] : []);
  // 1品目ずつ存在を確認するため、重複所持が多くても読み取り上限に影響されない。
  const results = await Promise.all(ids.map(async (itemId) => {
    const { data, error } = await supabase.from("user_items")
      .select("item_id")
      .eq("user_id", userId)
      .eq("item_id", itemId)
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data ? itemId : null;
  }));
  return { ownedIds: results.filter((id) => id !== null), source: "server" };
}
