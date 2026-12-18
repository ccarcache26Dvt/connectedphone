import type { Database, Json } from "@/integrations/supabase/types";
import type { Profile } from "@/lib/chat-data";

export type Publication = Database["public"]["Tables"]["social_publications"]["Row"];
export type PublicationKind = "status" | "post";
export type Mention = { id: string; name: string };
export const SOCIAL_MEDIA_LIMIT = 50 * 1024 * 1024;

export const REACTIONS = [
  { id: "like", emoji: "👍", label: "Me gusta" },
  { id: "funny", emoji: "😂", label: "Me divierte" },
  { id: "love", emoji: "❤️", label: "Me encanta" },
  { id: "sad", emoji: "😢", label: "Me entristece" },
  { id: "excited", emoji: "🤩", label: "Me emociona" },
  { id: "scared", emoji: "😨", label: "Me asusta" },
  { id: "angry", emoji: "😡", label: "Me enoja" },
  { id: "dislike", emoji: "🤢", label: "Me desagrada" },
] as const;

export function validateVideoDuration(kind: PublicationKind, seconds: number): void {
  const limit = kind === "status" ? 60 : 105;
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error("No se pudo leer la duración del video.");
  if (seconds > limit) throw new Error(kind === "status" ? "El estado admite videos de hasta 1 minuto." : "La publicación admite videos de hasta 1 minuto y 45 segundos.");
}

export function readVideoDuration(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(file);
    const finish = (error?: Error) => {
      clearTimeout(timer);
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
      if (error) reject(error);
    };
    const timer = window.setTimeout(() => finish(new Error("No se pudo leer la duración del video.")), 15000);
    video.preload = "metadata";
    video.onloadedmetadata = () => { const duration = video.duration; video.onloadedmetadata = null; video.onerror = null; finish(); resolve(duration); };
    video.onerror = () => { video.onerror = null; finish(new Error("No se pudo abrir este video.")); };
    video.src = url;
  });
}

export function mentionName(name: string): string {
  const clean = name.trim();
  return !clean || /^[\d+() .-]+$/.test(clean) ? "Usuario" : clean;
}

export function readMentions(value: Json): Mention[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item) || typeof item["id"] !== "string" || typeof item["name"] !== "string") return [];
    return [{ id: item["id"], name: mentionName(item["name"]) }];
  });
}

// Typed @phone references are resolved only against the author's chat contacts.
export function resolveMentions(text: string, contacts: Profile[]): { text: string; mentions: Mention[] } {
  const mentions = new Map<string, Mention>();
  const safeText = text.replace(/@\+?\d[\d-]{5,15}\d\b/g, (reference) => {
    const digits = reference.replace(/\D/g, "");
    if (digits.length < 7 || digits.length > 15) return reference;
    const contact = contacts.find((profile) => profile.phone.replace(/\D/g, "") === digits || (digits.length >= 8 && profile.phone.replace(/\D/g, "").endsWith(digits)));
    if (!contact) throw new Error("Ese número no corresponde a uno de tus contactos del chat.");
    const mention = { id: contact.id, name: mentionName(contact.display_name) };
    mentions.set(contact.id, mention);
    return `@${mention.name}`;
  });
  return { text: safeText, mentions: [...mentions.values()] };
}

export function hashtags(text: string): string[] {
  return [...new Set([...text.matchAll(/#([\p{L}\p{N}_]+)/gu)].map((match) => match[1]?.toLocaleLowerCase() ?? ""))].filter(Boolean);
}

export function isActivePublication(publication: Publication, now: number): boolean {
  return publication.expires_at === null || new Date(publication.expires_at).getTime() > now;
}

export function matchesPublication(publication: Publication, search: string): boolean {
  const query = search.trim().toLocaleLowerCase();
  if (!query) return true;
  if (query.startsWith("#")) return hashtags(`${publication.caption} ${publication.dedication}`).some((tag) => tag === query.slice(1));
  return `${publication.caption} ${publication.dedication} ${readMentions(publication.mentions).map((mention) => mention.name).join(" ")}`.toLocaleLowerCase().includes(query);
}

export function validatePublication(kind: PublicationKind, caption: string, dedication: string, file: { type: string; size: number } | null): void {
  if (kind === "status" && !file) throw new Error("Selecciona una foto o un video para tu estado.");
  if (!file && !caption.trim() && !dedication.trim()) throw new Error("Escribe algo o selecciona una foto o un video.");
  if (file && !/^(image|video)\//.test(file.type)) throw new Error("Selecciona una foto o un video.");
  if (file && file.size > SOCIAL_MEDIA_LIMIT) throw new Error("El archivo no puede superar 50 MB.");
}