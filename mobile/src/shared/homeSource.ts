import type { SupabaseClient } from "@supabase/supabase-js";
import { homeSource, roomPetId, type HomeSource, type HomeData } from "../../../src/lib/game/home-preview";

import { STARTER_PET_ID } from "../../../src/lib/game/growth";
import type { FurnitureSize } from "../../../src/lib/game/furniture";

export function serverHomeSource(supabase: SupabaseClient, userId: string): HomeSource {
  async function read(): Promise<HomeData> {
    const [catalog, party, placedResult] = await Promise.all([
      supabase.from("furniture_catalog").select("item_id,size"),
      supabase.rpc("my_pet_party"),
      supabase.from("home_furniture")
        .select("user_item_id::text,slot,x,y").eq("user_id", userId),
    ]);
    if (catalog.error) throw catalog.error;
    if (party.error) throw party.error;
    if (placedResult.error) throw placedResult.error;
    const sizes = new Map<string, FurnitureSize>(catalog.data.map(row => [row.item_id, row.size]));
    const petId = roomPetId(party.data);
    let petName = "ゆのすけ";
    if (petId !== STARTER_PET_ID) {
      const result = await supabase.from("items").select("name").eq("id", petId).single();
      if (result.error) throw result.error;
      petName = result.data.name;
    }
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
      for (const row of rows) {
        const size = sizes.get(row.item_id);
        if (!size) throw new Error("家具の大小を確認できませんでした。");
        owned.push({ id: row.id, itemId: row.item_id, name: row.items.name, size });
      }
      if (rows.length < pageSize) break;
    }
    return { owned, pet: { id: petId, name: petName }, placed: placedResult.data.map((row) => ({ id: String(row.user_item_id), slot: row.slot, x: row.x, y: row.y })) };
  }
  return homeSource({
    read,
    async save(placement, moving) {
      const { id, slot, x, y } = placement;
      const result = moving
        ? await supabase.from("home_furniture").update({ x, y }).eq("user_id", userId).eq("slot", slot).eq("user_item_id", id).select("slot").single()
        : await supabase.from("home_furniture").insert({ user_id: userId, slot, user_item_id: id, x, y }).select("slot").single();
      if (result.error) throw result.error;
    },
    async remove(placement) {
      const { error } = await supabase.from("home_furniture").delete()
        .eq("user_id", userId).eq("slot", placement.slot).eq("user_item_id", placement.id).select("slot").single();
      if (error) throw error;
    },
  });
}
