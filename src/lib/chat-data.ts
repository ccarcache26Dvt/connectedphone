import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

export type Profile = Database["public"]["Tables"]["profiles"]["Row"];
export type Message = Database["public"]["Tables"]["messages"]["Row"];
export type Conversation = Database["public"]["Tables"]["conversations"]["Row"];
export type MessageReaction = Database["public"]["Tables"]["message_reactions"]["Row"];

export type ConversationItem = {
  conv: Conversation;
  other: Profile | null;
  last: Message | null;
  unread: number;
};

export async function fetchConversations(me: string): Promise<ConversationItem[]> {
  const { data: convs, error } = await supabase
    .from("conversations")
    .select("*")
    .order("last_message_at", { ascending: false });
  if (error) throw error;
  if (!convs.length) return [];
  const otherIds = convs.map((c) => (c.user_a === me ? c.user_b : c.user_a));
  const [{ data: profiles, error: profileError }, summaries] =
    await Promise.all([
      supabase.from("profiles").select("*").in("id", otherIds),
      Promise.all(convs.map(async (conv) => {
        const [latest, unread] = await Promise.all([
          supabase.from("messages").select("*").eq("conversation_id", conv.id)
            .order("created_at", { ascending: false }).order("id", { ascending: false })
            .limit(1).maybeSingle(),
          supabase.from("messages").select("id", { count: "exact", head: true })
            .eq("conversation_id", conv.id).neq("sender_id", me).is("read_at", null),
        ]);
        if (latest.error) throw latest.error;
        if (unread.error) throw unread.error;
        return { id: conv.id, last: latest.data, unread: unread.count ?? 0 };
      })),
    ]);
  if (profileError) throw profileError;
  return convs.map((conv) => {
    const otherId = conv.user_a === me ? conv.user_b : conv.user_a;
    const summary = summaries.find((item) => item.id === conv.id);
    return {
      conv,
      other: profiles?.find((p) => p.id === otherId) ?? null,
      last: summary?.last ?? null,
      unread: summary?.unread ?? 0,
    };
  });
}

export async function fetchMessages(convId: string): Promise<Message[]> {
  // Page below the Data API cap; newest first so a concurrent insert cannot
  // leave the newest messages beyond the first page of an old history.
  const pageSize = 500;
  const messages = new Map<string, Message>();
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from("messages")
      .select("*")
      .eq("conversation_id", convId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    for (const message of data) messages.set(message.id, message);
    if (data.length < pageSize) break;
  }
  return [...messages.values()].sort((a, b) =>
    a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id),
  );
}

export async function fetchMessageReactions(convId: string): Promise<MessageReaction[]> {
  const pageSize = 500;
  const reactions = new Map<string, MessageReaction>();
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from("message_reactions")
      .select("message_id,user_id,reaction,created_at,messages!inner(conversation_id)")
      .eq("messages.conversation_id", convId)
      .order("message_id")
      .order("user_id")
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    for (const row of data) {
      const reaction = { message_id: row.message_id, user_id: row.user_id, reaction: row.reaction, created_at: row.created_at };
      reactions.set(`${row.message_id}:${row.user_id}`, reaction);
    }
    if (data.length < pageSize) break;
  }
  return [...reactions.values()];
}

export async function openConversationWith(me: string, phone: string): Promise<string> {
  const { data: otherId, error: profileError } = await supabase.rpc("find_user_by_phone", {
    _phone: phone,
  });
  if (profileError) throw profileError;
  if (!otherId) throw new Error("Ese número aún no está registrado en Connected");
  const other = { id: otherId };
  if (other.id === me) throw new Error("No puedes chatear contigo mismo");
  const [a, b] = [me, other.id].sort() as [string, string];
  const { data: existing, error: lookupError } = await supabase
    .from("conversations")
    .select("id")
    .eq("user_a", a)
    .eq("user_b", b)
    .maybeSingle();
  if (lookupError) throw lookupError;
  if (existing) return existing.id;
  const { data, error } = await supabase
    .from("conversations")
    .insert({ user_a: a, user_b: b })
    .select("id")
    .single();
  if (error?.code === "23505") {
    const { data: concurrent, error: retryError } = await supabase
      .from("conversations")
      .select("id")
      .eq("user_a", a)
      .eq("user_b", b)
      .single();
    if (retryError) throw retryError;
    return concurrent.id;
  }
  if (error) throw error;
  return data.id;
}

export function initials(name: string) {
  return name
    .replace(/^\+/, "")
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}
