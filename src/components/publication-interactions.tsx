import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, MessageCircle, Send, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { REACTIONS, mentionName } from "@/lib/social-features";
import type { Profile } from "@/lib/chat-data";

export function PublicationInteractions({ id, me, profiles }: { id: string; me: string; profiles: Profile[] }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reactorsOpen, setReactorsOpen] = useState(false);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [limit, setLimit] = useState(20);
  const reactions = useQuery({ queryKey: ["publication-reactions", me, id], refetchInterval: 15000, queryFn: async () => {
    const rows = [];
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await supabase.from("publication_reactions").select("user_id,reaction").eq("publication_id", id).order("user_id").range(offset, offset + 499);
      if (error) throw error;
      rows.push(...data);
      if (data.length < 500) break;
    }
    return rows;
  } });
  const comments = useQuery({ queryKey: ["publication-comments", me, id, limit], refetchInterval: 15000, queryFn: async () => {
    const { data, error, count } = await supabase.from("publication_comments").select("*", { count: "exact" }).eq("publication_id", id).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(limit);
    if (error) throw error;
    return { rows: data, count: count ?? 0 };
  } });
  const refresh = async () => { await Promise.all([qc.invalidateQueries({ queryKey: ["publication-reactions", me, id] }), qc.invalidateQueries({ queryKey: ["publication-comments", me, id] })]); };
  async function mutate(action: () => PromiseLike<{ error: { message: string } | null }>) {
    setBusy(true);
    try { const { error } = await action(); if (error) throw new Error(error.message); await refresh(); return true; }
    catch (error) { toast.error(error instanceof Error ? error.message : "No se pudo guardar."); return false; }
    finally { setBusy(false); }
  }
  const mine = reactions.data?.find((row) => row.user_id === me)?.reaction;
  return <div className="min-w-0 space-y-3 border-t p-3 sm:p-4">
    <div className="flex flex-wrap gap-1" role="group" aria-label="Reacciones">{REACTIONS.map((reaction) => {
      const count = reactions.data?.filter((row) => row.reaction === reaction.id).length ?? 0;
      return <Button key={reaction.id} variant={mine === reaction.id ? "secondary" : "ghost"} className="h-10 min-w-10 gap-1 px-2" aria-label={reaction.label} aria-pressed={mine === reaction.id} title={reaction.label} disabled={busy || reactions.isPending || Boolean(reactions.error)} onClick={() => { void mutate(() => mine === reaction.id ? supabase.from("publication_reactions").delete().eq("publication_id", id).eq("user_id", me) : supabase.from("publication_reactions").upsert({ publication_id: id, user_id: me, reaction: reaction.id }, { onConflict: "publication_id,user_id" })); }}><span className="text-xl">{reaction.emoji}</span>{count > 0 && <span className="text-xs">{count}</span>}</Button>;
    })}</div>
    <Button variant="ghost" size="sm" disabled={!reactions.data?.length} onClick={() => setReactorsOpen(true)}><Users />Ver quién reaccionó {reactions.data?.length ? `(${reactions.data.length})` : ""}</Button>
    <Dialog open={reactorsOpen} onOpenChange={setReactorsOpen}><DialogContent className="max-h-[80dvh] w-[calc(100%-1rem)] max-w-sm overflow-y-auto bg-panel"><DialogHeader><DialogTitle>Quién reaccionó</DialogTitle><DialogDescription>Reacciones de esta publicación.</DialogDescription></DialogHeader><div className="space-y-1">{reactions.data?.map((row) => {
      const reaction = REACTIONS.find((item) => item.id === row.reaction);
      const profile = profiles.find((item) => item.id === row.user_id);
      return <div key={row.user_id} className="flex min-w-0 items-center gap-3 rounded-md px-2 py-2"><span className="text-2xl">{reaction?.emoji ?? "❓"}</span><div className="min-w-0"><div className="truncate text-sm font-semibold">{row.user_id === me ? "Tú" : mentionName(profile?.display_name ?? "Usuario")}</div><div className="text-xs text-muted-foreground">{reaction?.label ?? "Reacción"}</div></div></div>;
    })}</div></DialogContent></Dialog>
    {(reactions.error || comments.error) && <div className="text-sm text-destructive">No se pudieron cargar las interacciones.<Button variant="link" onClick={() => { void refresh(); }}>Reintentar</Button></div>}
    <Button variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}><MessageCircle />Comentarios {comments.data?.count ?? 0}</Button>
    {open && <div className="min-w-0 space-y-3">
      <form className="flex items-end gap-2" onSubmit={(event) => { event.preventDefault(); if (!body.trim()) return; void mutate(() => supabase.from("publication_comments").insert({ publication_id: id, user_id: me, body: body.trim() })).then((saved) => { if (saved) setBody(""); }); }}>
        <Textarea aria-label="Escribir comentario" placeholder="Escribe un comentario…" className="min-h-16 min-w-0 flex-1 resize-y" maxLength={2000} disabled={busy} value={body} onChange={(event) => setBody(event.target.value)} />
        <Button type="submit" size="icon" className="shrink-0" aria-label="Enviar comentario" title="Enviar comentario" disabled={busy || !body.trim()}>{busy ? <Loader2 className="animate-spin" /> : <Send />}</Button>
      </form>
      {comments.isPending && <Loader2 className="animate-spin" />}
      {comments.data?.count === 0 && <p className="text-sm text-muted-foreground">Aún no hay comentarios.</p>}
      {comments.data?.rows.map((comment) => <div key={comment.id} className="flex min-w-0 items-start gap-2 border-b pb-3"><div className="min-w-0 flex-1"><div className="text-xs font-semibold">{mentionName(profiles.find((profile) => profile.id === comment.user_id)?.display_name ?? "Usuario")}{comment.user_id === me && " · Tú"}</div><p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{comment.body}</p></div>{comment.user_id === me && <Button variant="ghost" size="icon" className="shrink-0" aria-label="Eliminar comentario" title="Eliminar comentario" disabled={busy} onClick={() => { void mutate(() => supabase.from("publication_comments").delete().eq("id", comment.id).eq("user_id", me)); }}><Trash2 className="h-4 w-4" /></Button>}</div>)}
      {(comments.data?.count ?? 0) > limit && <Button variant="ghost" onClick={() => setLimit(limit + 20)}>Ver más comentarios</Button>}
    </div>}
  </div>;
}