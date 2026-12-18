import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { initials } from "@/lib/chat-data";
import { cn } from "@/lib/utils";

export function ProfilePhoto({ name, path, className }: { name: string; path?: string | null; className?: string }) {
  const { data: url } = useQuery({
    queryKey: ["profile-photo", path], enabled: Boolean(path), staleTime: 240000,
    queryFn: async () => {
      if (!path) return null;
      const { data, error } = await supabase.storage.from("profile-photos").createSignedUrl(path, 300);
      if (error) throw error;
      return data.signedUrl;
    },
  });
  return <span className={cn("grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-full bg-secondary font-semibold text-secondary-foreground", className)}>{url ? <img src={url} alt={`Foto de ${name}`} className="h-full w-full object-cover" /> : initials(name) || "?"}</span>;
}