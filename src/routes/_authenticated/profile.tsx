import { createFileRoute, Link } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Camera, Loader2, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { ProfilePhoto } from "@/components/profile-photo";
import { profileOptions } from "@/lib/profile-data";
import { validateProfileDescription, validateProfilePhoto } from "@/lib/profile-features";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated/profile")({
  head: () => ({ meta: [
    { title: "Mi perfil — Connected" }, { name: "description", content: "Tu foto y descripción personal en Connected." },
    { property: "og:title", content: "Mi perfil — Connected" }, { property: "og:description", content: "Tu foto y descripción personal en Connected." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" },
  ] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(profileOptions(context.user.id)),
  component: ProfilePage,
});

function ProfilePage() {
  const { user } = Route.useRouteContext();
  const { data: profile } = useSuspenseQuery(profileOptions(user.id));
  const qc = useQueryClient();
  const [description, setDescription] = useState(profile.description);
  const [file, setFile] = useState<File | null>(null);
  const [remove, setRemove] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!file) { setPreview(null); return; } const url = URL.createObjectURL(file); setPreview(url); return () => URL.revokeObjectURL(url); }, [file]);
  async function save() {
    setBusy(true);
    let uploaded: string | null = null;
    let saved = false;
    try {
      validateProfileDescription(description);
      let path = remove ? null : profile.avatar_path;
      if (file) {
        validateProfilePhoto(file);
        path = `${user.id}/${crypto.randomUUID()}`;
        const { error } = await supabase.storage.from("profile-photos").upload(path, file, { contentType: file.type });
        if (error) throw error;
        uploaded = path;
      }
      const { error } = await supabase.from("profiles").update({ description: description.trim(), avatar_path: path }).eq("id", user.id);
      if (error) throw error;
      saved = true;
      if (profile.avatar_path && profile.avatar_path !== path) {
        const { error: cleanupError } = await supabase.storage.from("profile-photos").remove([profile.avatar_path]);
        if (cleanupError) toast.warning("Perfil guardado; no se pudo retirar la foto anterior.");
      }
      await Promise.all([qc.invalidateQueries({ queryKey: ["profile", user.id] }), qc.invalidateQueries({ queryKey: ["social-feed", user.id] }), qc.invalidateQueries({ queryKey: ["conversations"] })]);
      setFile(null); setRemove(false); toast.success("Perfil guardado");
    } catch (error) {
      if (uploaded && !saved) await supabase.storage.from("profile-photos").remove([uploaded]);
      toast.error(error instanceof Error ? error.message : "No se pudo guardar el perfil.");
    } finally { setBusy(false); }
  }
  return <main className="min-h-dvh bg-background"><header className="border-b bg-panel"><div className="mx-auto flex max-w-xl items-center gap-3 px-4 py-4"><Button asChild variant="ghost" size="icon"><Link to="/chats" aria-label="Volver a chats"><ArrowLeft /></Link></Button><h1 className="font-display text-xl font-semibold">Mi perfil</h1></div></header>
    <form className="mx-auto max-w-xl space-y-6 px-4 py-8" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <fieldset disabled={busy} className="space-y-6">
        <div className="flex flex-wrap items-center gap-4">{preview ? <img src={preview} alt="Foto seleccionada" className="h-24 w-24 rounded-full object-cover" /> : <ProfilePhoto name={profile.display_name} path={remove ? null : profile.avatar_path} className="h-24 w-24 text-2xl" />}<div className="min-w-0"><div className="break-words text-lg font-semibold">{profile.display_name}</div><div className="mt-2 flex gap-2"><Button type="button" variant="outline" onClick={() => input.current?.click()}><Camera />Cambiar foto</Button>{(file || profile.avatar_path) && !remove && <Button type="button" variant="ghost" size="icon" aria-label="Quitar foto de perfil" title="Quitar foto de perfil" onClick={() => { setFile(null); setRemove(true); }}><Trash2 /></Button>}</div></div></div>
        <input ref={input} type="file" accept="image/*" aria-label="Foto de perfil" className="hidden" onChange={(event) => { const selected = event.target.files?.[0]; event.target.value = ""; if (!selected) return; try { validateProfilePhoto(selected); setFile(selected); setRemove(false); } catch (error) { toast.error(error instanceof Error ? error.message : "Foto inválida."); } }} />
        <div className="space-y-2"><Label htmlFor="profile-description">Descripción</Label><Textarea id="profile-description" maxLength={300} value={description} onChange={(event) => setDescription(event.target.value)} className="min-h-28" /><div className="text-right text-xs text-muted-foreground">{description.length}/300</div></div>
      </fieldset><Button type="submit" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Save />}Guardar perfil</Button>
    </form></main>;
}