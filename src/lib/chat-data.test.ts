import { beforeEach, describe, expect, it, vi } from "vitest";

const { from, rpc } = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from, rpc } }));
import { fetchConversations, fetchMessageReactions, fetchMessages, openConversationWith, type Message } from "./chat-data";

function chain(result: object) {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    insert: vi.fn(),
    maybeSingle: vi.fn(),
    single: vi.fn(),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  query.insert.mockReturnValue(query);
  query.maybeSingle.mockResolvedValue(result);
  query.single.mockResolvedValue(result);
  return query;
}

describe("phone-number conversations", () => {
  beforeEach(() => {
    from.mockReset();
    rpc.mockReset();
  });

  it("reopens an existing conversation instead of losing its history", async () => {
    rpc.mockResolvedValueOnce({ data: "b", error: null });
    from.mockReturnValueOnce(chain({ data: { id: "saved-conversation" }, error: null }));
    expect(await openConversationWith("a", "50588881234")).toBe("saved-conversation");
    expect(from).toHaveBeenCalledTimes(1);
  });

  it("creates a conversation for the registered phone number", async () => {
    rpc.mockResolvedValueOnce({ data: "a", error: null });
    const insert = chain({ data: { id: "new-conversation" }, error: null });
    from.mockReturnValueOnce(chain({ data: null, error: null })).mockReturnValueOnce(insert);
    expect(await openConversationWith("b", "50588881234")).toBe("new-conversation");
    expect(rpc).toHaveBeenCalledWith("find_user_by_phone", { _phone: "50588881234" });
    expect(insert.insert).toHaveBeenCalledWith({ user_a: "a", user_b: "b" });
  });

  it("reuses the same conversation when both people start it simultaneously", async () => {
    rpc.mockResolvedValueOnce({ data: "b", error: null });
    from
      .mockReturnValueOnce(chain({ data: null, error: null }))
      .mockReturnValueOnce(chain({ data: null, error: { code: "23505" } }))
      .mockReturnValueOnce(chain({ data: { id: "shared-conversation" }, error: null }));
    expect(await openConversationWith("a", "50588881234")).toBe("shared-conversation");
  });
});

describe("complete conversation history", () => {
  beforeEach(() => from.mockReset());

  function paginated<T>(rows: T[], error: object | null = null) {
    const query = {
      select: vi.fn(), eq: vi.fn(), order: vi.fn(),
      range: vi.fn(async (start: number, end: number) => ({ data: rows.slice(start, end + 1), error })),
    };
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    query.order.mockReturnValue(query);
    from.mockReturnValue(query);
    return query;
  }

  it("loads the newest message and older history beyond 1000 rows", async () => {
    const rows: Message[] = Array.from({ length: 1021 }, (_, index) => ({
      id: `message-${String(index).padStart(4, "0")}`, conversation_id: "conversation",
      sender_id: "sender", body: `text-${index}`, created_at: new Date(index * 1000).toISOString(),
      encryption_version: 0, attachment_path: null, attachment_type: null,
      attachment_name: null, read_at: null, reply_to_message_id: null,
    }));
    const query = paginated([...rows].reverse());
    const result = await fetchMessages("conversation");
    expect(result).toEqual(rows);
    expect(result.at(-1)?.body).toBe("text-1020");
    expect(query.range.mock.calls).toEqual([[0, 499], [500, 999], [1000, 1499]]);
    expect(query.eq).toHaveBeenCalledWith("conversation_id", "conversation");
  });

  it("does not present a failed read as an empty conversation", async () => {
    paginated([], { message: "Read failed" });
    await expect(fetchMessages("conversation")).rejects.toEqual({ message: "Read failed" });
  });

  it("loads all message reactions in pages and hides the joined conversation data", async () => {
    const rows = Array.from({ length: 501 }, (_, index) => ({
      message_id: `message-${String(index).padStart(4, "0")}`, user_id: `user-${index % 2}`,
      reaction: "like", created_at: new Date(index * 1000).toISOString(), messages: { conversation_id: "conversation" },
    }));
    const query = paginated(rows);
    const result = await fetchMessageReactions("conversation");
    expect(result).toHaveLength(501);
    expect(result[0]).toEqual({ message_id: "message-0000", user_id: "user-0", reaction: "like", created_at: new Date(0).toISOString() });
    expect(query.eq).toHaveBeenCalledWith("messages.conversation_id", "conversation");
    expect(query.range.mock.calls).toEqual([[0, 499], [500, 999]]);
  });

  it("gets each chat's latest message and exact unread count without a shared 500-row cap", async () => {
    const conv = { id: "conv", user_a: "me", user_b: "peer" };
    const latest = { id: "newest", conversation_id: "conv" };
    const conversationQuery = { select: vi.fn(), order: vi.fn() };
    conversationQuery.select.mockReturnValue(conversationQuery);
    conversationQuery.order.mockResolvedValue({ data: [conv], error: null });
    const profileQuery = { select: vi.fn(), in: vi.fn() };
    profileQuery.select.mockReturnValue(profileQuery);
    profileQuery.in.mockResolvedValue({ data: [{ id: "peer" }], error: null });
    const latestQuery = chain({ data: latest, error: null });
    const query = { ...latestQuery, order: vi.fn(), limit: vi.fn() };
    query.select.mockReturnValue(query); query.eq.mockReturnValue(query);
    query.order.mockReturnValue(query); query.limit.mockReturnValue(query);
    const unreadQuery = { select: vi.fn(), eq: vi.fn(), neq: vi.fn(), is: vi.fn() };
    unreadQuery.select.mockReturnValue(unreadQuery); unreadQuery.eq.mockReturnValue(unreadQuery);
    unreadQuery.neq.mockReturnValue(unreadQuery);
    unreadQuery.is.mockResolvedValue({ data: null, count: 1021, error: null });
    from.mockReturnValueOnce(conversationQuery).mockReturnValueOnce(profileQuery)
      .mockReturnValueOnce(query).mockReturnValueOnce(unreadQuery);
    const result = await fetchConversations("me");
    expect(result[0]?.last).toEqual(latest);
    expect(result[0]?.unread).toBe(1021);
    expect(unreadQuery.select).toHaveBeenCalledWith("id", { count: "exact", head: true });
    expect(query.limit).toHaveBeenCalledWith(1);
  });
});
