import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export function profileOptions(me: string) {
  return queryOptions({ queryKey: ["profile", me], queryFn: async () => {
    const { data, error } = await supabase.from("profiles").select("*").eq("id", me).single();
    if (error) throw error;
    return data;
  } });
}