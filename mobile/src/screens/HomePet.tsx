import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { AppState, Text } from "react-native";

export function HomePet({ supabase, userId }: { supabase: SupabaseClient; userId: string }) {
  const [name, setName] = useState<string | null>(null);

  useEffect(() => {
    let generation = 0;
    async function load() {
      const current = ++generation;
      const { data: lead, error } = await supabase.from("user_pet_party")
        .select("item_id").eq("user_id", userId).order("slot", { ascending: true }).limit(1).maybeSingle();
      let nextName: string | null = null;
      if (!error) {
        if (lead === null) {
          nextName = "ゆのすけ";
        } else {
          const item = await supabase.from("items").select("name").eq("id", lead.item_id).maybeSingle();
          if (!item.error) nextName = item.data?.name ?? null;
        }
      }
      if (generation === current) setName(nextName);
    }
    void load();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void load();
    });
    return () => {
      generation++;
      sub.remove();
    };
  }, [supabase, userId]);

  return name ? <Text>お湯わらし　{name}</Text> : null;
}
