import type { SupabaseClient } from "@supabase/supabase-js";
import { availableSlot, HomeCapacityError, type HomeSource, type HomeData } from "../../../src/lib/game/home-preview";

export function serverHomeSource(supabase: SupabaseClient, userId: string): HomeSource {
  async function read(): Promise<HomeData> {
    const placedResult = await supabase.from("home_furniture")
      .select("user_item_id::text,slot,x,y").eq("user_id", userId);
    if (placedResult.error) throw placedResult.error;
    const owned: HomeData["owned"] = [];
    // 所持品の重複も個々の行として表示する。
    const pageSize = 200;
    for (let offset = 0; ; offset += pageSize) {
      const result = await supabase.from("user_items")
        .select("id::text,item_id,items!inner(name,kind)")
        .eq("user_id", userId).eq("items.kind", "furniture").order("id")
        .range(offset, offset + pageSize - 1);
      if (result.error) throw result.error;
      const rows = result.data as unknown as { id: string; item_id: string; items: { name: string } }[];
      owned.push(...rows.map((row) => ({ id: row.id, itemId: row.item_id, name: row.items.name })));
      if (rows.length < pageSize) break;
    }
    return { owned, placed: placedResult.data.map((row) => ({ id: String(row.user_item_id), slot: row.slot, x: row.x, y: row.y })) };
  }
  return {
    read,
    async place(item, x, y, current) {
      const previous = current.placed.find((entry) => entry.id === item.id);
      const slot = previous?.slot ?? availableSlot(current.placed);
      if (slot === null) throw new HomeCapacityError("full");
      // DB の制約と RLS が本人の所持・種類・上限を判定する。
      const result = previous
        ? await supabase.from("home_furniture").update({ x, y }).eq("user_id", userId).eq("slot", slot).eq("user_item_id", item.id).select("slot").single()
        : await supabase.from("home_furniture").insert({ user_id: userId, slot, user_item_id: item.id, x, y }).select("slot").single();
      if (result.error) throw result.error;
      return read();
    },
    async remove(placement) {
      const { error } = await supabase.from("home_furniture").delete()
        .eq("user_id", userId).eq("slot", placement.slot).eq("user_item_id", placement.id).select("slot").single();
      if (error) throw error;
      return read();
    },
  };
}
