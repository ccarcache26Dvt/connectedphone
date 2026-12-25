import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { format, isToday, isYesterday, formatDistanceToNow } from "date-fns";
import { es } from "date-fns/locale";
import {
  ArrowDown,
  ArrowLeft,
  Camera,
  Check,
  CheckCheck,
  FileText,
  Image as ImageIcon,
  LogOut,
  MessageCircle,
  Mic,
  MoreVertical,
  Palette,
  Paperclip,
  Pencil,
  Plus,
  Reply,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ContactNicknameDialog } from "@/components/contact-nickname-dialog";
import { ChatPhotoGallery } from "@/components/chat-photo-gallery";
import { MessageReference } from "@/components/message-reference";
import { MessageReactionControl } from "@/components/message-reaction-control";
import { ProfilePhoto } from "@/components/profile-photo";
import { ConnectedNavigation } from "@/components/connected-navigation";
import { useAttachmentUrl } from "@/hooks/use-attachment-url";
import { fetchContactNicknames } from "@/lib/contact-nicknames";
import { contactName, conversationPhotos, findReplyTarget, newIncomingMessageIds, type DisplayMessage } from "@/lib/chat-features";
import {
  fetchConversations,
  fetchMessageReactions,
  fetchMessages,
  openConversationWith,
  type ConversationItem,
  type Message,
  type MessageReaction,
  type Profile,
} from "@/lib/chat-data";
import { normalizePhone, formatPhone } from "@/lib/phone";
import { cn } from "@/lib/utils";
import {
  conversationKey,
  decryptPayload,
  encryptFile,
  encryptPayload,
} from "@/lib/message-encryption";
import { applyChatPalette, getChatPalette, type ChatPaletteId } from "@/lib/chat-themes";
import { InstallPwaButton } from "@/components/install-pwa-button";
import { ensurePushSubscription } from "@/lib/push-subscribe";
import { notifyNewMessage } from "@/lib/push.functions";
import { CameraCaptureDialog } from "@/components/camera-capture-dialog";
import { ChatCustomizerDialog } from "@/components/chat-customizer-dialog";
import {
  loadWallpaperConfig,
  saveWallpaperConfig,
  wallpaperPresets,
  type ChatWallpaperConfig,
} from "@/lib/chat-wallpaper";
import {
  isPwaInstalled,
  isNotificationSupported,
  requestPwaNotificationPermission,
  showPwaSystemNotification,
} from "@/lib/pwa-notifications";

// Effects depend on these arrays: keep their identity stable while queries load.
const EMPTY_MESSAGES: Message[] = [];
const EMPTY_MESSAGE_REACTIONS: MessageReaction[] = [];

export const Route = createFileRoute("/_authenticated/chats")({
  validateSearch: z.object({ c: z.string().optional() }),
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Chats — Connected" },
      { name: "description", content: "Tus conversaciones, apodos personales, fotos compartidas y respuestas a mensajes en Connected." },
      { property: "og:title", content: "Chats — Connected" },
      { property: "og:description", content: "Tus conversaciones, apodos personales, fotos compartidas y respuestas a mensajes en Connected." },
    ],
  }),
  component: ChatsPage,
});

function timeLabel(iso: string) {
  const d = new Date(iso);
  if (isToday(d)) return format(d, "HH:mm");
  if (isYesterday(d)) return "Ayer";
  return format(d, "dd/MM/yy");
}

function formatRecordingDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
}

function ChatsPage() {
  const { user } = Route.useRouteContext();
  const me = user.id;
  const { c: activeId } = Route.useSearch();
  const navigate = useNavigate({ from: "/chats" });
  const qc = useQueryClient();
  const [online, setOnline] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");
  const [newOpen, setNewOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteId, setPaletteId] = useState<ChatPaletteId>("violet");
  const [wallpaper, setWallpaper] = useState<ChatWallpaperConfig>(() => loadWallpaperConfig(me));

  useEffect(() => {
    const saved = localStorage.getItem(`connected-chat-palette:${me}`);
    const selected = getChatPalette(saved ?? "violet");
    setPaletteId(selected.id);
    applyChatPalette(selected.id);
    setWallpaper(loadWallpaperConfig(me));
  }, [me]);

  function choosePalette(id: ChatPaletteId) {
    setPaletteId(id);
    localStorage.setItem(`connected-chat-palette:${me}`, id);
    applyChatPalette(id);
  }

  function handleSaveWallpaper(cfg: ChatWallpaperConfig) {
    setWallpaper(cfg);
    saveWallpaperConfig(me, cfg);
  }

  const { data: myProfile } = useQuery({
    queryKey: ["profile", me],
    queryFn: async () => (await supabase.from("profiles").select("*").eq("id", me).single()).data,
  });
  const { data: convs = [] } = useQuery({
    queryKey: ["conversations", me],
    queryFn: () => fetchConversations(me),
  });
  const { data: nicknames = {} } = useQuery({
    queryKey: ["contact-nicknames", me],
    queryFn: () => fetchContactNicknames(me),
  });
  const nicknamesRef = useRef(nicknames);
  nicknamesRef.current = nicknames;

  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const convsRef = useRef(convs);
  convsRef.current = convs;

  // Realtime: new / updated messages and conversations
  useEffect(() => {
    // Si la app está instalada como PWA y las notificaciones no se han configurado aún, solicitar permiso
    if (isPwaInstalled() && isNotificationSupported()) {
      if (Notification.permission === "default") {
        void requestPwaNotificationPermission().then((p) => {
          if (p === "granted") void ensurePushSubscription(me);
        });
      } else if (Notification.permission === "granted") {
        void ensurePushSubscription(me);
      }
    }

    const ch = supabase
      .channel("db-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, (payload) => {
        const row = (payload.new ?? payload.old) as Message;
        qc.invalidateQueries({ queryKey: ["conversations", me] });
        if (row?.conversation_id)
          qc.invalidateQueries({ queryKey: ["messages", row.conversation_id] });

        // Notificaciones nativas para la bandeja del teléfono:
        // Solo caen si está instalada como PWA (si no está instalada, no se emite nada).
        if (payload.eventType === "INSERT" && row && row.sender_id !== me && isPwaInstalled()) {
          const isDocHidden = typeof document !== "undefined" && document.hidden;
          const isDifferentConv = activeIdRef.current !== row.conversation_id;
          if (isDocHidden || isDifferentConv) {
            const senderItem = convsRef.current.find((c) => c.conv.id === row.conversation_id);
            const senderName = senderItem?.other
              ? contactName(senderItem.other, nicknamesRef.current[senderItem.other.id])
              : "Connected";
            void showPwaSystemNotification({
              title: senderName,
              body: row.attachment_path ? "Te envió una foto o archivo" : "Nuevo mensaje privado",
              conversationId: row.conversation_id,
            });
          }
        }
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "conversations" }, () => {
        qc.invalidateQueries({ queryKey: ["conversations", me] });
      })
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [me, qc]);

  // Presence: who is online
  useEffect(() => {
    const ch = supabase.channel("online-users", { config: { presence: { key: me } } });
    ch.on("presence", { event: "sync" }, () => setOnline(new Set(Object.keys(ch.presenceState()))));
    ch.subscribe(async (status) => {
      if (status === "SUBSCRIBED") await ch.track({ at: Date.now() });
    });
    // The query builder is lazy: it only runs when awaited/then'd.
    const touch = () => {
      void supabase
        .from("profiles")
        .update({ last_seen: new Date().toISOString() })
        .eq("id", me)
        .then(({ error }) => {
          if (error) console.error("No se pudo actualizar la última conexión", error);
        });
    };
    const onVisibility = () => touch();
    document.addEventListener("visibilitychange", onVisibility);
    touch();
    const t = setInterval(touch, 60_000);
    window.addEventListener("beforeunload", touch);
    return () => {
      clearInterval(t);
      window.removeEventListener("beforeunload", touch);
      document.removeEventListener("visibilitychange", onVisibility);
      touch();
      supabase.removeChannel(ch);
    };
  }, [me]);

  const active = convs.find((c) => c.conv.id === activeId) ?? null;
  const filtered = convs.filter((c) => {
    const q = filter.toLowerCase();
    return (
      !q ||
      contactName(c.other, c.other ? nicknames[c.other.id] : null).toLowerCase().includes(q) ||
      c.other?.display_name.toLowerCase().includes(q) ||
      c.other?.phone.includes(q.replace(/\D/g, "") || "~")
    );
  });

  const emptyWallpaperStyle = useMemo<React.CSSProperties>(() => {
    if (!wallpaper || wallpaper.mode === "none") return {};
    if (wallpaper.mode === "custom" && wallpaper.customUrl) {
      return {
        backgroundImage: `url(${wallpaper.customUrl})`,
        backgroundSize: "cover",
        backgroundPosition: "center",
        opacity: wallpaper.opacity ?? 0.35,
        filter: wallpaper.blur ? `blur(${wallpaper.blur}px)` : undefined,
      };
    }
    if (wallpaper.mode === "preset" && wallpaper.presetId) {
      const preset = wallpaperPresets.find((p) => p.id === wallpaper.presetId);
      if (preset) {
        return {
          ...preset.style,
          opacity: wallpaper.opacity ?? 0.35,
          filter: wallpaper.blur ? `blur(${wallpaper.blur}px)` : undefined,
        };
      }
    }
    return {};
  }, [wallpaper]);

  async function signOut() {
    await qc.cancelQueries();
    qc.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }

  return (
    <div className="flex h-dvh w-full min-w-0 overflow-hidden bg-background">
      {/* Sidebar */}
      <aside
        className={cn(
          "flex h-full min-h-0 w-full min-w-0 shrink-0 flex-col border-r bg-panel md:w-80 lg:w-[380px]",
          active && "hidden md:flex",
        )}
      >
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-3 px-3 py-4 sm:px-4">
          <div className="min-w-0 flex items-center gap-3">
            <Avatar name={myProfile?.display_name ?? ""} path={myProfile?.avatar_path ?? null} />
            <div className="min-w-0 leading-tight">
              <div className="truncate font-display text-lg font-semibold">Connected</div>
              <div className="truncate text-sm">{myProfile?.display_name}</div>
              <div className="truncate text-xs text-muted-foreground">
                {myProfile && formatPhone(myProfile.phone)}
              </div>
            </div>
          </div>
          <div className="col-span-2 flex shrink-0 justify-end gap-1 [&>button]:h-9 [&>button]:w-9 [&>button]:shrink-0 lg:col-span-1 lg:gap-0 lg:[&>button]:h-8 lg:[&>button]:w-8">
            <Button
              size="icon"
              variant="ghost"
              onClick={() => setPaletteOpen(true)}
              aria-label="Personalizar fondo, colores y notificaciones"
              title="Personalizar fondo, colores y notificaciones"
            >
              <Palette className="h-5 w-5" />
            </Button>
            <InstallPwaButton />
            <Button
              size="icon"
              variant="ghost"
              onClick={() => setNewOpen(true)}
              aria-label="Nuevo chat"
            >
              <Plus className="h-5 w-5" />
            </Button>
            <Button size="icon" variant="ghost" onClick={signOut} aria-label="Cerrar sesión">
              <LogOut className="h-5 w-5" />
            </Button>
          </div>
        </div>
        <ConnectedNavigation active="chats" />
        <div className="px-4 py-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Buscar chat"
              className="pl-9"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
        </div>
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          {filtered.length === 0 && (
            <div className="px-6 py-16 text-center text-sm text-muted-foreground">
              Aún no tienes chats.
              <Button className="mt-4 w-full" onClick={() => setNewOpen(true)}>
                <Plus className="h-4 w-4" /> Nuevo chat
              </Button>
            </div>
          )}
          {filtered.map((item) => (
            <ConvRow
              key={item.conv.id}
              item={item}
              nickname={item.other ? nicknames[item.other.id] ?? "" : ""}
              me={me}
              active={item.conv.id === activeId}
              online={!!item.other && online.has(item.other.id)}
              onClick={() => navigate({ search: { c: item.conv.id } })}
            />
          ))}
        </div>
      </aside>

      {/* Chat panel */}
      <section className={cn("h-full min-h-0 min-w-0 flex-1", !active && "hidden md:flex")}>
        {active ? (
          <ChatPanel
            key={active.conv.id}
            item={active}
            nickname={active.other ? nicknames[active.other.id] ?? "" : ""}
            me={me}
            online={!!active.other && online.has(active.other.id)}
            onBack={() => navigate({ search: {} })}
            wallpaper={wallpaper}
            onOpenCustomizer={() => setPaletteOpen(true)}
          />
        ) : (
          <div className="relative flex h-full w-full flex-col items-center justify-center gap-4 text-center overflow-hidden">
            {wallpaper.mode !== "none" && (
              <div
                className="pointer-events-none absolute inset-0 z-0 transition-opacity duration-300"
                style={emptyWallpaperStyle}
              />
            )}
            <div
              className={cn(
                "relative z-10 flex h-full w-full flex-col items-center justify-center gap-4 text-center",
                wallpaper.mode === "none" && "chat-canvas",
              )}
            >
              <span className="grid h-16 w-16 place-items-center rounded-2xl bg-primary text-primary-foreground shadow-lg">
                <MessageCircle className="h-8 w-8" />
              </span>
              <h2 className="text-2xl font-semibold">Connected</h2>
              <p className="max-w-xs text-sm text-muted-foreground">
                Elige una conversación o inicia una nueva con un número de teléfono.
              </p>
            </div>
          </div>
        )}
      </section>

      <NewChatDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        me={me}
        onOpened={(id) => {
          qc.invalidateQueries({ queryKey: ["conversations", me] });
          navigate({ search: { c: id } });
        }}
      />
      <ChatCustomizerDialog
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        paletteId={paletteId}
        onSelectPalette={choosePalette}
        wallpaper={wallpaper}
        onSaveWallpaper={handleSaveWallpaper}
      />
    </div>
  );
}

function Avatar({
  name,
  path,
  online,
  size = "md",
}: {
  name: string;
  path?: string | null;
  online?: boolean;
  size?: "md" | "sm";
}) {
  return (
    <div className="relative shrink-0">
      <ProfilePhoto name={name} path={path ?? null} className={size === "sm" ? "h-9 w-9 text-sm" : "h-11 w-11"} />
      {online && (
        <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-panel bg-online" />
      )}
    </div>
  );
}

function ConvRow({
  item,
  nickname,
  me,
  active,
  online,
  onClick,
}: {
  item: ConversationItem;
  nickname: string;
  me: string;
  active: boolean;
  online: boolean;
  onClick: () => void;
}) {
  const name = contactName(item.other, nickname);
  const last = item.last;
  const preview = last
    ? last.encryption_version > 0
      ? last.attachment_path
        ? "🔒 Mensaje cifrado"
        : "🔒 Mensaje privado"
      : "🔒 Historial anterior (sin cifrar)"
    : "Nuevo chat";
  return (
    <Button
      variant="ghost"
      onClick={onClick}
      className={cn(
        "flex h-auto w-full justify-start whitespace-normal rounded-none items-center gap-3 px-4 py-3 text-left",
        active && "bg-accent",
      )}
    >
      <Avatar name={name} path={item.other?.avatar_path ?? null} online={online} />
      <div className="min-w-0 flex-1">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-baseline gap-2">
          <span className="truncate font-semibold">{name}</span>
          {last && (
            <span
              className={cn(
                "shrink-0 text-xs",
                item.unread ? "text-primary" : "text-muted-foreground",
              )}
            >
              {timeLabel(last.created_at)}
            </span>
          )}
        </div>
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
          <span className="flex min-w-0 items-center gap-1 truncate text-sm text-muted-foreground">
            {last && last.sender_id === me && <Ticks read={!!last.read_at} />}
            <span className="truncate">{preview}</span>
          </span>
          {item.unread > 0 && (
            <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-primary px-1.5 text-[11px] font-bold text-primary-foreground">
              {item.unread}
            </span>
          )}
        </div>
      </div>
    </Button>
  );
}

function Ticks({ read }: { read: boolean }) {
  return read ? (
    <CheckCheck className="h-4 w-4 shrink-0 text-read" />
  ) : (
    <Check className="h-4 w-4 shrink-0 opacity-70" />
  );
}

const textMessageSchema = z.object({ kind: z.literal("text"), text: z.string() });
const attachmentMessageSchema = z.object({
  kind: z.literal("attachment"),
  name: z.string(),
  mime: z.string(),
  iv: z.string(),
});
const voiceMessageSchema = z.object({
  kind: z.literal("voice"),
  name: z.string(),
  mime: z.string(),
  iv: z.string(),
});
const encryptedMessageSchema = z.discriminatedUnion("kind", [
  textMessageSchema,
  attachmentMessageSchema,
  voiceMessageSchema,
]);

function ChatPanel({
  item,
  nickname,
  me,
  online,
  onBack,
  wallpaper,
  onOpenCustomizer,
}: {
  item: ConversationItem;
  nickname: string;
  me: string;
  online: boolean;
  onBack: () => void;
  wallpaper: ChatWallpaperConfig;
  onOpenCustomizer: () => void;
}) {
  const convId = item.conv.id;
  const other = item.other;
  const name = contactName(other, nickname);
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [typing, setTyping] = useState(false);
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [nicknameOpen, setNicknameOpen] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [selectedPhotoId, setSelectedPhotoId] = useState<string | null>(null);
  const [replyTarget, setReplyTarget] = useState<DisplayMessage | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [displayMessages, setDisplayMessages] = useState<DisplayMessage[]>([]);
  const [chatKey, setChatKey] = useState<CryptoKey | null>(null);
  const [encryptionError, setEncryptionError] = useState("");
  const [awayFromBottom, setAwayFromBottom] = useState(false);
  const [newMessageIds, setNewMessageIds] = useState<string[]>([]);
  const [reactionBusy, setReactionBusy] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const awayFromBottomRef = useRef(false);
  const knownMessageIdsRef = useRef<Set<string>>(new Set());
  const fileRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const discardRecordingRef = useRef(false);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const lastTypingSent = useRef(0);

  const photos = useMemo(() => conversationPhotos(displayMessages), [displayMessages]);

  useEffect(() => {
    if (!highlightedId) return;
    const timer = setTimeout(() => setHighlightedId(null), 2000);
    return () => clearTimeout(timer);
  }, [highlightedId]);

  function jumpToMessage(id: string) {
    const element = document.getElementById(`message-${id}`);
    if (!element) return;
    element.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "center" });
    setHighlightedId(id);
  }

  function selectReply(message: DisplayMessage) {
    if (sending || recording) return;
    setReplyTarget(message);
    composerRef.current?.focus();
  }

  function openGallery(photoId: string | null = null) {
    setSelectedPhotoId(photoId);
    setGalleryOpen(true);
  }

  const { data: messages = EMPTY_MESSAGES } = useQuery({
    queryKey: ["messages", convId],
    queryFn: () => fetchMessages(convId),
  });
  const { data: messageReactions = EMPTY_MESSAGE_REACTIONS } = useQuery({
    queryKey: ["message-reactions", convId],
    queryFn: () => fetchMessageReactions(convId),
    refetchInterval: 10_000,
  });

  async function reactToMessage(messageId: string, reaction: string) {
    if (reactionBusy) return;
    setReactionBusy(true);
    try {
      const mine = messageReactions.find((row) => row.message_id === messageId && row.user_id === me);
      const request = mine?.reaction === reaction
        ? supabase.from("message_reactions").delete().eq("message_id", messageId).eq("user_id", me)
        : supabase.from("message_reactions").upsert({ message_id: messageId, user_id: me, reaction }, { onConflict: "message_id,user_id" });
      const { error } = await request;
      if (error) throw error;
      await qc.invalidateQueries({ queryKey: ["message-reactions", convId] });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo guardar la reacción.");
    } finally {
      setReactionBusy(false);
    }
  }

  const peerId = other?.id;
  const peerEncryptionProfile = useQuery({
    queryKey: ["encryption-profile", peerId],
    enabled: !!peerId,
    queryFn: async () => {
      if (!peerId) throw new Error("Falta el identificador del contacto.");
      const { data, error } = await supabase
        .from("profiles")
        .select("public_key")
        .eq("id", peerId)
        .single();
      if (error) throw error;
      return data;
    },
  });
  const peerPublicKey = peerEncryptionProfile.data
    ? peerEncryptionProfile.data.public_key
    : (other?.public_key ?? null);

  useEffect(() => {
    if (!peerId) return;
    const channel = supabase
      .channel(`encryption-profile:${peerId}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "profiles", filter: `id=eq.${peerId}` },
        () => {
          void qc.invalidateQueries({ queryKey: ["encryption-profile", peerId] });
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [peerId, qc]);

  useEffect(() => {
    let cancelled = false;
    setChatKey(null);
    if (peerEncryptionProfile.error) {
      setEncryptionError("No se pudo verificar la clave pública de la otra persona.");
      return;
    }
    if (!peerPublicKey) {
      setEncryptionError(
        "El cifrado estará disponible cuando la otra persona inicie sesión en Connected.",
      );
      return;
    }
    setEncryptionError("");
    conversationKey(me, convId, peerPublicKey)
      .then((key) => {
        if (!cancelled) setChatKey(key);
      })
      .catch((error: unknown) => {
        if (!cancelled)
          setEncryptionError(
            error instanceof Error ? error.message : "No se pudo iniciar el cifrado privado.",
          );
      });
    return () => {
      cancelled = true;
    };
  }, [me, convId, peerPublicKey, peerEncryptionProfile.error]);

  useEffect(() => {
    const legacyAndHidden = messages.map((message) =>
      message.encryption_version === 0
        ? { ...message, legacyHistory: true }
        : { ...message, body: null, attachment_name: null, attachment_type: null },
    );
    setDisplayMessages(legacyAndHidden);
    if (!chatKey) return;
    let cancelled = false;
    Promise.all(
      messages.map(async (message): Promise<DisplayMessage> => {
        if (message.encryption_version === 0 || !message.body) return message;
        try {
          const parsed = encryptedMessageSchema.safeParse(
            JSON.parse(await decryptPayload(message.body, chatKey)),
          );
          if (!parsed.success)
            throw new Error("El contenido privado tiene un formato no reconocido.");
          if (parsed.data.kind === "text") return { ...message, body: parsed.data.text };
          return {
            ...message,
            body: null,
            attachment_name: parsed.data.name,
            attachment_type: parsed.data.mime,
            fileIv: parsed.data.iv,
          };
        } catch (error) {
          console.error("No se pudo descifrar un mensaje", { messageId: message.id, error });
          return { ...message, body: null, decryptError: true };
        }
      }),
    ).then((result) => {
      if (!cancelled) setDisplayMessages(result);
    });
    return () => {
      cancelled = true;
    };
  }, [messages, chatKey]);

  // Typing indicator
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const ch = supabase.channel(`typing:${convId}`);
    ch.on("broadcast", { event: "typing" }, ({ payload }) => {
      if (payload.user === me) return;
      setTyping(true);
      clearTimeout(timer);
      timer = setTimeout(() => setTyping(false), 3000);
    }).subscribe();
    channelRef.current = ch;
    return () => {
      clearTimeout(timer);
      supabase.removeChannel(ch);
    };
  }, [convId, me]);

  useEffect(() => {
    if (awayFromBottomRef.current) {
      const incoming = newIncomingMessageIds(messages, knownMessageIdsRef.current, me);
      if (incoming.length) setNewMessageIds((current) => [...new Set([...current, ...incoming])]);
    }
    knownMessageIdsRef.current = new Set(messages.map((message) => message.id));
  }, [messages, me]);

  async function markIncomingRead() {
    const unread = messages.filter((message) => message.sender_id !== me && !message.read_at);
    if (!unread.length) return;
    const { error } = await supabase.from("messages").update({ read_at: new Date().toISOString() }).in("id", unread.map((message) => message.id));
    if (!error) await qc.invalidateQueries({ queryKey: ["conversations", me] });
  }

  // Only mark incoming messages as read while the reader is at the newest messages.
  useEffect(() => {
    if (!awayFromBottomRef.current) void markIncomingRead();
  }, [messages, me, qc]);

  useEffect(() => {
    if (!awayFromBottomRef.current) bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [displayMessages.length, typing]);

  function updateScrollPosition() {
    const element = scrollRef.current;
    if (!element) return;
    const away = element.scrollHeight - element.scrollTop - element.clientHeight > 120;
    const wasAway = awayFromBottomRef.current;
    awayFromBottomRef.current = away;
    setAwayFromBottom(away);
    if (!away && wasAway) {
      setNewMessageIds([]);
      void markIncomingRead();
    }
  }

  function goToNewMessages() {
    const target = newMessageIds.find((id) => messages.some((message) => message.id === id));
    if (target) jumpToMessage(target);
    else bottomRef.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
    awayFromBottomRef.current = false;
    setAwayFromBottom(false);
    setNewMessageIds([]);
    void markIncomingRead();
  }

  useEffect(
    () => () => {
      discardRecordingRef.current = true;
      recorderRef.current?.stop();
      streamRef.current?.getTracks().forEach((track) => track.stop());
    },
    [],
  );

  useEffect(() => {
    if (!recording) {
      setRecordingSeconds(0);
      return;
    }
    const interval = setInterval(() => {
      setRecordingSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [recording]);

  function cancelRecording() {
    discardRecordingRef.current = true;
    recorderRef.current?.stop();
    setRecording(false);
  }

  function onType(v: string) {
    setText(v);
    const now = Date.now();
    if (now - lastTypingSent.current > 1500) {
      lastTypingSent.current = now;
      channelRef.current?.send({ type: "broadcast", event: "typing", payload: { user: me } });
    }
  }

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const encryptedBody = chatKey
        ? await encryptPayload(JSON.stringify({ kind: "text", text: body }), chatKey)
        : body;
      const { error } = await supabase.from("messages").insert({
        conversation_id: convId,
        sender_id: me,
        body: encryptedBody,
        encryption_version: chatKey ? 1 : 0,
        reply_to_message_id: replyTarget?.id ?? null,
      });
      if (error) throw error;
      void notifyNewMessage({ data: { conversationId: convId } }).catch(() => {});
      setText("");
      setReplyTarget(null);
      qc.invalidateQueries({ queryKey: ["messages", convId] });
      qc.invalidateQueries({ queryKey: ["conversations", me] });
    } catch (error) {
      toast.error(
        error instanceof Error
          ? `No se pudo enviar el mensaje cifrado: ${error.message}`
          : "No se pudo enviar el mensaje cifrado.",
      );
    } finally {
      setSending(false);
    }
  }

  async function sendFile(file: File, kind: "attachment" | "voice" = "attachment"): Promise<void> {
    if (sending) return;
    if (file.size > 20 * 1024 * 1024) {
      toast.error("Máximo 20 MB por archivo");
      return;
    }
    setSending(true);
    if (!chatKey) {
      try {
        const ext = file.name.includes(".") ? file.name.split(".").pop() : "bin";
        const path = `${convId}/${crypto.randomUUID()}.${ext}`;
        const { error: uploadError } = await supabase.storage
          .from("attachments")
          .upload(path, file, { contentType: file.type || "application/octet-stream" });
        if (uploadError) throw uploadError;
        const { error } = await supabase.from("messages").insert({
          conversation_id: convId,
          sender_id: me,
          body: null,
          attachment_path: path,
          attachment_type: file.type || "application/octet-stream",
          attachment_name: kind === "voice" ? "Nota de voz" : file.name,
          encryption_version: 0,
          reply_to_message_id: replyTarget?.id ?? null,
        });
        if (error) throw error;
        setReplyTarget(null);
        void notifyNewMessage({ data: { conversationId: convId } }).catch(() => {});
        qc.invalidateQueries({ queryKey: ["messages", convId] });
        qc.invalidateQueries({ queryKey: ["conversations", me] });
      } catch (error) {
        toast.error(
          `No se pudo enviar el archivo: ${error instanceof Error ? error.message : "error"}`,
        );
      } finally {
        setSending(false);
      }
      return;
    }
    try {
      const encryptedFile = await encryptFile(file, chatKey);
      const encryptedBody = await encryptPayload(
        JSON.stringify({
          kind,
          name: kind === "voice" ? "Nota de voz" : file.name,
          mime: file.type || "application/octet-stream",
          iv: encryptedFile.iv,
        }),
        chatKey,
      );
      const path = `${convId}/${crypto.randomUUID()}.enc`;
      const { error: uploadError } = await supabase.storage
        .from("attachments")
        .upload(path, new Blob([encryptedFile.data], { type: "application/octet-stream" }), {
          contentType: "application/octet-stream",
        });
      if (uploadError) throw uploadError;
      const { error } = await supabase.from("messages").insert({
        conversation_id: convId,
        sender_id: me,
        body: encryptedBody,
        attachment_path: path,
        attachment_type: "application/octet-stream",
        attachment_name: null,
        encryption_version: 1,
        reply_to_message_id: replyTarget?.id ?? null,
      });
      if (error) throw error;
      setReplyTarget(null);
      void notifyNewMessage({ data: { conversationId: convId } }).catch(() => {});
      qc.invalidateQueries({ queryKey: ["messages", convId] });
      qc.invalidateQueries({ queryKey: ["conversations", me] });
    } catch (error) {
      toast.error(
        error instanceof Error
          ? `No se pudo enviar el archivo cifrado: ${error.message}`
          : "No se pudo enviar el archivo cifrado.",
      );
    } finally {
      setSending(false);
    }
  }

  async function toggleRecording() {
    if (recording) {
      recorderRef.current?.stop();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      toast.error("Este navegador no permite grabar notas de voz.");
      return;
    }
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : undefined;
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onstop = () => {
        stream?.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        recorderRef.current = null;
        setRecording(false);
        if (chunks.length && !discardRecordingRef.current) {
          const type = recorder.mimeType || "audio/webm";
          const extension = type.split("/")[1]?.split(";")[0] || "webm";
          void sendFile(new File(chunks, `nota-de-voz.${extension}`, { type }), "voice");
        }
      };
      recorderRef.current = recorder;
      discardRecordingRef.current = false;
      recorder.start();
      setRecording(true);
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      toast.error(
        error instanceof Error
          ? `No se pudo acceder al micrófono: ${error.message}`
          : "No se pudo acceder al micrófono.",
      );
    }
  }

  const grouped = useMemo(() => {
    const out: { day: string; items: DisplayMessage[] }[] = [];
    for (const m of displayMessages) {
      const d = new Date(m.created_at);
      const day = isToday(d)
        ? "Hoy"
        : isYesterday(d)
          ? "Ayer"
          : format(d, "d 'de' MMMM yyyy", { locale: es });
      if (out.at(-1)?.day !== day) out.push({ day, items: [] });
      out.at(-1)?.items.push(m);
    }
    return out;
  }, [displayMessages]);

  const wallpaperStyle = useMemo<React.CSSProperties>(() => {
    if (!wallpaper || wallpaper.mode === "none") return {};
    if (wallpaper.mode === "custom" && wallpaper.customUrl) {
      return {
        backgroundImage: `url(${wallpaper.customUrl})`,
        backgroundSize: "cover",
        backgroundPosition: "center",
        opacity: wallpaper.opacity ?? 0.35,
        filter: wallpaper.blur ? `blur(${wallpaper.blur}px)` : undefined,
      };
    }
    if (wallpaper.mode === "preset" && wallpaper.presetId) {
      const preset = wallpaperPresets.find((p) => p.id === wallpaper.presetId);
      if (preset) {
        return {
          ...preset.style,
          opacity: wallpaper.opacity ?? 0.35,
          filter: wallpaper.blur ? `blur(${wallpaper.blur}px)` : undefined,
        };
      }
    }
    return {};
  }, [wallpaper]);

  return (
    <div className="relative flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden">
      {/* Capa de fondo personalizado */}
      {wallpaper && wallpaper.mode !== "none" && (
        <div
          className="pointer-events-none absolute inset-0 z-0 transition-opacity duration-300"
          style={wallpaperStyle}
        />
      )}

      <header className="relative z-10 grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b bg-panel/95 px-3 py-3 backdrop-blur sm:px-4">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
        <Button
          size="icon"
          variant="ghost"
          className="shrink-0 md:hidden"
          onClick={onBack}
          aria-label="Volver"
        >
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <Avatar name={name} path={other?.avatar_path ?? null} online={online} size="sm" />
        <div className="min-w-0 leading-tight">
          <div className="truncate font-semibold" title={name}>{name}</div>
          {other?.description && <div className="max-w-48 truncate text-xs text-muted-foreground" title={other.description}>{other.description}</div>}
          <div
            className={cn("truncate text-xs", typing || online ? "text-online" : "text-muted-foreground")}
          >
            {typing ? "escribiendo…" : online ? "en línea" : other ? lastSeenLabel(other) : ""}
          </div>
        </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            size="icon"
            variant="ghost"
            onClick={() => openGallery()}
            aria-label="Galería de fotos"
            title="Galería de fotos"
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            <ImageIcon className="h-4 w-4" />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon" variant="ghost" className="shrink-0" aria-label="Opciones del contacto" title="Opciones del contacto"><MoreVertical className="h-4 w-4" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem disabled={!other} onSelect={() => setNicknameOpen(true)}><Pencil />{nickname ? "Editar apodo" : "Poner apodo"}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => openGallery()}><ImageIcon />Fotos compartidas</DropdownMenuItem>
              <DropdownMenuItem onSelect={onOpenCustomizer}><Sparkles />Personalizar fondo y colores</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <div
            className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground"
            title="Cifrado de extremo a extremo"
          >
            <ShieldCheck className="h-4 w-4 text-online" />
            <span className="hidden sm:inline">Cifrado</span>
          </div>
        </div>
      </header>

      <div
        ref={scrollRef}
        onScroll={updateScrollPosition}
        className={cn(
          "relative z-10 min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-3 py-6 [overflow-wrap:anywhere] sm:px-4 lg:px-10",
          wallpaper.mode === "none" ? "chat-canvas" : "bg-transparent",
        )}
      >
        {messages.some((message) => message.encryption_version === 0) && (
          <div className="mx-auto mb-5 flex max-w-2xl items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-foreground">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
            <span>
              El historial anterior a la activación del cifrado se conserva y está marcado; esos
              mensajes antiguos aún no están cifrados.
            </span>
          </div>
        )}
        {encryptionError && (
          <div className="mx-auto mb-5 max-w-2xl rounded-xl border border-border bg-panel p-3 text-sm text-muted-foreground">
            {encryptionError}
          </div>
        )}
        {grouped.map((g) => (
          <div key={g.day} className="space-y-1.5">
            <div className="sticky top-0 z-10 my-4 flex justify-center">
              <span className="rounded-full bg-panel px-3 py-1 text-xs text-muted-foreground shadow">
                {g.day}
              </span>
            </div>
            {g.items.map((m) => (
              <Bubble key={m.id} m={m} mine={m.sender_id === me} chatKey={chatKey}
                replyTo={findReplyTarget(displayMessages, convId, m.reply_to_message_id)}
                me={me} contactName={name} onReply={() => selectReply(m)}
                replyDisabled={sending || recording} highlighted={highlightedId === m.id}
                reactions={messageReactions.filter((reaction) => reaction.message_id === m.id)}
                reactionDisabled={reactionBusy} onReact={(reaction) => void reactToMessage(m.id, reaction)}
                onJump={jumpToMessage} onOpenPhoto={() => openGallery(m.id)} />
            ))}
          </div>
        ))}
        {typing && (
          <div className="mt-2 inline-flex gap-1 rounded-2xl rounded-bl-sm bg-bubble-in px-4 py-3">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className="h-2 w-2 animate-bounce rounded-full bg-muted-foreground"
                style={{ animationDelay: `${i * 150}ms` }}
              />
            ))}
          </div>
        )}
        <div ref={bottomRef} />
      </div>
      {awayFromBottom && <Button type="button" size="icon" className="absolute bottom-24 right-4 z-20 h-12 w-12 rounded-full shadow-lg" onClick={goToNewMessages} aria-label={newMessageIds.length ? `Ir a ${newMessageIds.length} mensajes nuevos` : "Ir al último mensaje"} title={newMessageIds.length ? "Ir a mensajes nuevos" : "Ir al último mensaje"}>
        <ArrowDown className="h-5 w-5" />
        {newMessageIds.length > 0 && <span className="absolute -right-1 -top-1 grid min-h-5 min-w-5 place-items-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground ring-2 ring-background">{newMessageIds.length}</span>}
      </Button>}

      {replyTarget && (
        <div className="relative z-10 grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-t bg-panel px-3 py-2">
          <MessageReference message={replyTarget} senderName={replyTarget.sender_id === me ? "Tú" : name} onClick={() => jumpToMessage(replyTarget.id)} />
          <Button type="button" variant="ghost" size="icon" disabled={sending} onClick={() => setReplyTarget(null)} aria-label="Cancelar respuesta" title="Cancelar respuesta"><X className="h-4 w-4" /></Button>
        </div>
      )}
      {recording ? (
        <div className="relative z-10 grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-t bg-panel/95 px-3 py-3 backdrop-blur sm:px-4">
          <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1 sm:flex sm:gap-3">
            <span className="relative flex h-3 w-3 shrink-0">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-destructive opacity-75" />
              <span className="relative inline-flex h-3 w-3 rounded-full bg-destructive" />
            </span>
            <span className="min-w-0 text-sm font-medium text-destructive">Grabando nota de voz…</span>
            <span className="col-start-2 w-fit shrink-0 rounded-md bg-muted px-2 py-0.5 font-mono text-xs font-semibold text-foreground">
              {formatRecordingDuration(recordingSeconds)}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={cancelRecording}
              className="text-muted-foreground hover:text-destructive"
              title="Cancelar y descartar nota"
              aria-label="Cancelar y descartar nota"
            >
              <Trash2 className="h-5 w-5" />
            </Button>
            <Button
              type="button"
              size="icon"
              className="h-10 w-10 rounded-full bg-primary text-primary-foreground shadow-md hover:bg-primary/90"
              onClick={toggleRecording}
              title="Finalizar y enviar nota"
              aria-label="Finalizar y enviar nota"
            >
              <Send className="h-4 w-4" />
            </Button>
          </div>
        </div>
      ) : (
        <form
          onSubmit={send}
          className="relative z-10 grid shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-1 border-t bg-panel/95 px-2 py-3 backdrop-blur sm:gap-2 sm:px-3"
        >
          <input
            ref={fileRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) sendFile(f);
              e.target.value = "";
            }}
          />
          <div className="flex shrink-0 items-center gap-0 sm:gap-1 [&>button]:h-8 [&>button]:w-8 [&>button]:shrink-0 sm:[&>button]:h-9 sm:[&>button]:w-9">
          <Button
            type="button"
            size="icon"
            variant="ghost"
            onClick={() => fileRef.current?.click()}
            disabled={sending}
            aria-label="Adjuntar archivo"
            title="Adjuntar archivo"
          >
            <Paperclip className="h-5 w-5" />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            onClick={() => setCameraOpen(true)}
            disabled={sending}
            aria-label="Tomar foto con la cámara"
            title="Tomar foto con la cámara"
          >
            <Camera className="h-5 w-5" />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            onClick={toggleRecording}
            disabled={sending}
            aria-label="Grabar nota de voz"
            title="Grabar nota de voz"
          >
            <Mic className="h-5 w-5" />
          </Button>
          </div>
          <Input
            ref={composerRef}
            value={text}
            onChange={(e) => onType(e.target.value)}
            placeholder={sending ? "Cifrando y enviando…" : "Escribe un mensaje"}
            className="h-11 min-w-0 w-full rounded-full"
          />
          <Button
            type="submit"
            size="icon"
            className="h-10 w-10 shrink-0 rounded-full sm:h-11 sm:w-11"
            disabled={sending || !text.trim()}
            aria-label="Enviar"
          >
            <Send className="h-5 w-5" />
          </Button>
        </form>
      )}

      <CameraCaptureDialog
        open={cameraOpen}
        onOpenChange={setCameraOpen}
        onCapture={(file) => void sendFile(file, "attachment")}
      />
      {other && <ContactNicknameDialog open={nicknameOpen} onOpenChange={setNicknameOpen} ownerId={me} contact={other} nickname={nickname} />}
      <ChatPhotoGallery open={galleryOpen} onOpenChange={setGalleryOpen} photos={photos}
        selectedId={selectedPhotoId} onSelect={setSelectedPhotoId} contactName={name}
        chatKey={chatKey} onShowMessage={jumpToMessage} />
    </div>
  );
}

function lastSeenLabel(p: Profile) {
  return `últ. vez ${formatDistanceToNow(new Date(p.last_seen), { addSuffix: true, locale: es })}`;
}

function Bubble({
  m,
  mine,
  chatKey,
  replyTo,
  me,
  contactName,
  onReply,
  replyDisabled,
  highlighted,
  reactions,
  reactionDisabled,
  onReact,
  onJump,
  onOpenPhoto,
}: {
  m: DisplayMessage;
  mine: boolean;
  chatKey: CryptoKey | null;
  replyTo: DisplayMessage | null;
  me: string;
  contactName: string;
  onReply: () => void;
  replyDisabled: boolean;
  highlighted: boolean;
  reactions: MessageReaction[];
  reactionDisabled: boolean;
  onReact: (reaction: string) => void;
  onJump: (id: string) => void;
  onOpenPhoto: () => void;
}) {
  return (
    <div id={`message-${m.id}`} data-message-id={m.id} className={cn("flex min-w-0 scroll-mt-16", mine ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "min-w-0 max-w-[85%] rounded-2xl px-3 py-2 shadow-sm [overflow-wrap:anywhere] sm:max-w-[78%] lg:max-w-[60%]",
          mine
            ? "rounded-br-sm bg-bubble-out text-bubble-out-foreground"
            : "rounded-bl-sm bg-bubble-in text-bubble-in-foreground",
          highlighted && "ring-2 ring-primary",
        )}
      >
        {m.reply_to_message_id && <MessageReference message={replyTo} senderName={replyTo ? replyTo.sender_id === me ? "Tú" : contactName : "Respuesta"} onClick={() => onJump(m.reply_to_message_id ?? "")} />}
        {m.legacyHistory && (
          <div
            className="mb-1 flex items-center gap-1 text-[10px] text-amber-500"
            title="Este mensaje se guardó antes de activar el cifrado"
          >
            <ShieldAlert className="h-3 w-3 shrink-0" />
            Historial anterior sin cifrar
          </div>
        )}
        {m.attachment_path && m.encryption_version === 0 && <Attachment m={m} chatKey={chatKey} onOpenPhoto={onOpenPhoto} />}
        {m.attachment_path && m.encryption_version > 0 && m.fileIv && !m.decryptError && (
          <Attachment m={m} chatKey={chatKey} onOpenPhoto={onOpenPhoto} />
        )}
        {m.attachment_path && m.encryption_version > 0 && !m.fileIv && !m.decryptError && (
          <p className="text-sm italic text-muted-foreground">
            Archivo cifrado; esperando la clave privada.
          </p>
        )}
        {m.decryptError && (
          <p className="text-sm italic text-muted-foreground">No se pudo descifrar este mensaje.</p>
        )}
        {m.encryption_version > 0 && !m.body && !m.attachment_path && !m.decryptError && (
          <p className="text-sm italic text-muted-foreground">
            Mensaje cifrado; esperando la clave privada.
          </p>
        )}
        {m.body && <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{m.body}</p>}
        <div className="mt-0.5 flex items-center justify-between gap-3 text-[10px]">
          <div className="flex min-w-0 flex-wrap items-center"><Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0 opacity-70 hover:opacity-100" onClick={onReply} disabled={replyDisabled} aria-label="Responder mensaje" title="Responder mensaje"><Reply className="h-3.5 w-3.5" /></Button><MessageReactionControl me={me} reactions={reactions} disabled={reactionDisabled} onReact={onReact} /></div>
          <span className="flex shrink-0 items-center gap-1 opacity-70">
          {format(new Date(m.created_at), "HH:mm")}
          {mine &&
            (m.read_at ? (
              <CheckCheck className="h-3.5 w-3.5 text-read" />
            ) : (
              <Check className="h-3.5 w-3.5" />
            ))}
          </span>
        </div>
      </div>
    </div>
  );
}

function Attachment({ m, chatKey, onOpenPhoto }: { m: DisplayMessage; chatKey: CryptoKey | null; onOpenPhoto: () => void }) {
  const { url: mediaUrl, error, retry } = useAttachmentUrl(m, chatKey);
  if (error) return <div className="flex items-center gap-2 text-xs text-muted-foreground"><span>No se pudo cargar el archivo.</span><Button size="icon" variant="ghost" onClick={retry} aria-label="Reintentar cargar archivo" title="Reintentar cargar archivo"><Reply /></Button></div>;

  if (m.attachment_type?.startsWith("audio/")) {
    return mediaUrl ? (
      <audio
        controls
        preload="metadata"
        src={mediaUrl}
        className="mb-1 block w-72 min-w-0 max-w-full"
        aria-label="Nota de voz"
      />
    ) : (
      <div className="mb-1 h-10 w-56 max-w-full animate-pulse rounded-xl bg-muted" />
    );
  }
  if (m.attachment_type?.startsWith("image/")) {
    return mediaUrl ? (
      <Button type="button" variant="ghost" onClick={onOpenPhoto} aria-label="Abrir foto en la galería" className="block h-auto min-w-0 max-w-full p-0 hover:bg-transparent">
        <img
          src={mediaUrl}
          alt={m.attachment_name ?? "Foto"}
          className="mb-1 block h-auto max-h-80 max-w-full rounded-xl object-contain"
        />
      </Button>
    ) : (
      <div className="mb-1 h-48 w-56 max-w-full animate-pulse rounded-xl bg-muted" />
    );
  }
  return (
    <a
      href={mediaUrl ?? "#"}
      download={m.attachment_name ?? undefined}
      target="_blank"
      rel="noreferrer"
      className="mb-1 grid min-w-0 max-w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-2 rounded-xl bg-background/20 px-3 py-2"
    >
      <FileText className="h-6 w-6 shrink-0" />
      <span className="min-w-0 truncate text-sm font-medium" title={m.attachment_name ?? undefined}>{m.attachment_name}</span>
    </a>
  );
}

function NewChatDialog({
  open,
  onOpenChange,
  me,
  onOpened,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  me: string;
  onOpened: (id: string) => void;
}) {
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    const p = normalizePhone(phone);
    if (!p) {
      toast.error("Número inválido. Incluye el código de país");
      return;
    }
    setBusy(true);
    try {
      const id = await openConversationWith(me, p);
      onOpenChange(false);
      setPhone("");
      onOpened(id);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-panel">
        <DialogHeader>
          <DialogTitle>Nuevo chat</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <Input
            type="tel"
            autoFocus
            placeholder="+505 8888 1234"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? "Buscando…" : "Iniciar chat"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
