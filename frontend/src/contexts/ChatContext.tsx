import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { io, type Socket } from "socket.io-client";
import { useAuth } from "../hooks/useAuth";
import { socketUrl } from "../lib/config";
import { decryptMessage, encryptMessage, getOrCreateKeyPair } from "../lib/crypto";
import type { DirectoryUser, Message } from "../types/chat";

export type ChatContextValue = {
  users: DirectoryUser[];
  filteredUsers: DirectoryUser[];
  selectedUser: DirectoryUser | null;
  selectedUserId: string | null;
  messages: Message[];
  loadingUsers: boolean;
  loadingMessages: boolean;
  searchQuery: string;
  body: string;
  image: File | null;
  notice: string;
  busy: boolean;
  setSearchQuery: (value: string) => void;
  setBody: (value: string) => void;
  setImage: (file: File | null) => void;
  setNotice: (value: string) => void;
  selectUser: (user: DirectoryUser | null) => void;
  loadUsers: () => Promise<void>;
  loadMessages: () => Promise<void>;
  sendMessage: () => Promise<void>;
};

export const ChatContext = createContext<ChatContextValue | null>(null);

export function ChatProvider({ children }: { children: ReactNode }) {
  const { identity, apiCall } = useAuth();
  const [users, setUsers] = useState<DirectoryUser[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [body, setBody] = useState("");
  const [image, setImage] = useState<File | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const selectedUser = useMemo(
    () => users.find((u) => u.id === selectedUserId) ?? null,
    [users, selectedUserId],
  );

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.display_name.toLowerCase().includes(q) ||
        u.phone_number.toLowerCase().includes(q),
    );
  }, [users, searchQuery]);

  const totalUnread = useMemo(
    () => users.reduce((sum, u) => sum + (u.id === selectedUserId ? 0 : u.unread_count), 0),
    [users, selectedUserId],
  );

  useEffect(() => {
    document.title =
      totalUnread > 0 ? `(${totalUnread}) Messaging Dashboard` : "Messaging Dashboard";
  }, [totalUnread]);

  const markConversationRead = useCallback(
    async (peerId: string) => {
      setUsers((prev) =>
        prev.map((u) => (u.id === peerId && u.unread_count > 0 ? { ...u, unread_count: 0 } : u)),
      );
      try {
        await apiCall(`/conversations/${encodeURIComponent(peerId)}/read`, { method: "PUT" });
      } catch {
        // Non-fatal; unread count will resync on next fetch
      }
    },
    [apiCall],
  );

  const loadUsers = useCallback(async () => {
    if (!identity) return;
    setLoadingUsers(true);
    try {
      const rows = (await apiCall("/users")) as DirectoryUser[];
      const keyPair = await getOrCreateKeyPair(identity.id);
      const enriched = await Promise.all(
        rows.map(async (row) => {
          if (!row.last_message_ciphertext || !row.last_message_iv || !row.public_key) {
            return { ...row, last_message_preview: null };
          }
          try {
            const preview = await decryptMessage(
              row.last_message_ciphertext,
              row.last_message_iv,
              keyPair.privateKey,
              JSON.parse(row.public_key) as JsonWebKey,
            );
            return { ...row, last_message_preview: preview };
          } catch {
            return { ...row, last_message_preview: "Encrypted message" };
          }
        }),
      );
      setUsers(enriched);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not load users");
    } finally {
      setLoadingUsers(false);
    }
  }, [apiCall, identity]);

  const loadMessages = useCallback(async () => {
    if (!identity || !selectedUser?.phone_number) return;
    setLoadingMessages(true);
    try {
      const rows = (await apiCall(
        `/messages?receiver=${encodeURIComponent(selectedUser.phone_number)}`,
      )) as Message[];
      const keyPair = await getOrCreateKeyPair(identity.id);
      const decoded = await Promise.all(
        rows.map(async (row) => {
          try {
            const peerPublicKey =
              row.sender_id === identity.id ? row.receiver_public_key : row.sender_public_key;
            return {
              ...row,
              plaintext: await decryptMessage(
                row.body_ciphertext,
                row.encryption_iv,
                keyPair.privateKey,
                JSON.parse(peerPublicKey) as JsonWebKey,
              ),
            };
          } catch {
            return { ...row, plaintext: "Unable to decrypt on this device" };
          }
        }),
      );
      setMessages(decoded.reverse());
      void markConversationRead(selectedUser.id);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not load messages");
    } finally {
      setLoadingMessages(false);
    }
  }, [apiCall, identity, markConversationRead, selectedUser?.id, selectedUser?.phone_number]);

  const selectUser = useCallback(
    (user: DirectoryUser | null) => {
      setSelectedUserId(user ? user.id : null);
      setNotice("");
      if (user) void markConversationRead(user.id);
    },
    [markConversationRead],
  );

  const sendMessage = useCallback(async () => {
    if (!identity || !selectedUser || !body.trim() || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const receiverKey = (await apiCall(
        `/users/by-phone/${encodeURIComponent(selectedUser.phone_number)}/public-key`,
      )) as { public_key: string };
      const pair = await getOrCreateKeyPair(identity.id);
      const encrypted = await encryptMessage(
        body,
        pair.privateKey,
        JSON.parse(receiverKey.public_key) as JsonWebKey,
        pair.publicKey,
      );
      const formData = new FormData();
      formData.set("sender", identity.phoneNumber ?? identity.phone_number ?? "");
      formData.set("receiver", selectedUser.phone_number);
      formData.set("body_ciphertext", encrypted.ciphertext);
      formData.set("encryption_iv", encrypted.iv);
      formData.set("sender_key_fp", encrypted.fingerprint);
      if (image) formData.set("image", image);

      await apiCall("/messages", {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body: formData,
      });
      setBody("");
      setImage(null);
      void loadMessages();
      void loadUsers();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Message failed");
    } finally {
      setBusy(false);
    }
  }, [apiCall, body, busy, identity, image, loadMessages, loadUsers, selectedUser]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    if (selectedUser) void loadMessages();
    else setMessages([]);
  }, [selectedUser, loadMessages]);

  useEffect(() => {
    if (!identity) return;
    const socket: Socket = io(socketUrl, { withCredentials: true });
    socket.on("message.status_updated", () => {
      void loadUsers();
      void loadMessages();
    });
    return () => {
      socket.disconnect();
    };
  }, [identity, loadUsers, loadMessages]);

  return (
    <ChatContext.Provider
      value={{
        users,
        filteredUsers,
        selectedUser,
        selectedUserId,
        messages,
        loadingUsers,
        loadingMessages,
        searchQuery,
        body,
        image,
        notice,
        busy,
        setSearchQuery,
        setBody,
        setImage,
        setNotice,
        selectUser,
        loadUsers,
        loadMessages,
        sendMessage,
      }}
    >
      {children}
    </ChatContext.Provider>
  );
}
