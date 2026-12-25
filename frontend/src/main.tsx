import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { io, type Socket } from "socket.io-client";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { decryptMessage, encryptMessage, getOrCreateKeyPair } from "./lib/crypto";
import {
  IconArrowLeft,
  IconImage,
  IconLock,
  IconLogout,
  IconPaperclip,
  IconRefresh,
  IconSearch,
  IconSend,
  IconX,
  StatusTick,
} from "./components/Icons";
import "./style.css";

type Identity = {
  id: string;
  email: string;
  phoneNumber?: string;
  displayName?: string;
  phone_number?: string;
  display_name?: string;
};

type DirectoryUser = {
  id: string;
  display_name: string;
  phone_number: string;
  public_key: string | null;
  has_public_key: boolean;
  last_message_id: string | null;
  last_message_at: string | null;
  last_message_status: string | null;
  last_message_sender_id: string | null;
  last_message_ciphertext: string | null;
  last_message_iv: string | null;
  last_message_has_attachment: boolean;
  last_message_preview?: string | null;
  unread_count: number;
};

type Message = {
  id: string;
  sender_id: string;
  receiver_id: string;
  body_ciphertext: string;
  encryption_iv: string;
  sender_key_fp: string;
  sender_public_key: string;
  receiver_public_key: string;
  sender_phone: string;
  attachment_data?: string;
  status: string;
  created_at: string;
  receiver: string;
  plaintext?: string;
};

const api = import.meta.env.VITE_API_URL ?? "http://localhost:3001";
const provider = import.meta.env.VITE_AUTH_PROVIDER ?? "local";
const supabase: SupabaseClient | undefined =
  provider === "supabase" && import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY
    ? createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY)
    : undefined;

const AVATAR_COLORS = [
  "#00a884",
  "#53bdeb",
  "#7f66ff",
  "#ff7b6b",
  "#d49a3a",
  "#e06c9f",
  "#38b2ac",
  "#5c7cfa",
];

function avatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function getInitials(name: string, fallback = "?"): string {
  const cleaned = name.trim();
  if (!cleaned) return fallback;
  const parts = cleaned.split(/\s+/);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return cleaned.slice(0, 2).toUpperCase();
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatSidebarTime(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) return formatTime(iso);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();
  if (isYesterday) return "Yesterday";
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

function Avatar({ name, seed, size = "md" }: { name: string; seed: string; size?: "sm" | "md" }) {
  const sizeClass = size === "sm" ? "h-10 w-10 text-sm" : "h-11 w-11 text-sm";
  return (
    <div
      className={`${sizeClass} flex shrink-0 items-center justify-center rounded-full font-semibold text-[#111b21] select-none`}
      style={{ backgroundColor: avatarColor(seed) }}
      aria-hidden="true"
    >
      {getInitials(name)}
    </div>
  );
}

function App() {
  const [token, setToken] = useState(sessionStorage.getItem("access-token") ?? "");
  const [identity, setIdentity] = useState<Identity | null>(() => {
    const value = sessionStorage.getItem("identity");
    return value ? (JSON.parse(value) as Identity) : null;
  });

  // Auth form state
  const [registerMode, setRegisterMode] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [phone, setPhone] = useState("");
  const [displayName, setDisplayName] = useState("");

  // Chat state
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

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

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

  const apiCall = useCallback(
    async (path: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      if (token) headers.set("Authorization", `Bearer ${token}`);
      const response = await fetch(`${api}${path}`, { ...init, headers });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? `Request failed (${response.status})`);
      return data;
    },
    [token],
  );

  const markConversationRead = useCallback(
    async (peerId: string) => {
      if (!token || !identity?.id) return;
      setUsers((prev) =>
        prev.map((u) => (u.id === peerId && u.unread_count > 0 ? { ...u, unread_count: 0 } : u)),
      );
      try {
        await apiCall(`/conversations/${encodeURIComponent(peerId)}/read`, { method: "PUT" });
      } catch {
        // Non-fatal; unread count will resync on next fetch
      }
    },
    [apiCall, identity?.id, token],
  );

  const getUnreadCount = useCallback(
    (user: DirectoryUser): number => (user.id === selectedUserId ? 0 : user.unread_count),
    [selectedUserId],
  );

  const totalUnread = useMemo(
    () => users.reduce((sum, u) => sum + getUnreadCount(u), 0),
    [users, getUnreadCount],
  );

  useEffect(() => {
    document.title = totalUnread > 0 ? `(${totalUnread}) Messaging Dashboard` : "Messaging Dashboard";
  }, [totalUnread]);

  const loadUsers = useCallback(async () => {
    if (!token || !identity) return;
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
  }, [apiCall, identity, token]);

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
      // API returns newest-first; display oldest-first like WhatsApp
      const ordered = decoded.reverse();
      setMessages(ordered);
      if (selectedUser?.id) {
        void markConversationRead(selectedUser.id);
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not load messages");
    } finally {
      setLoadingMessages(false);
    }
  }, [apiCall, identity, markConversationRead, selectedUser?.id, selectedUser?.phone_number]);

  useEffect(() => {
    if (identity && token) void loadUsers();
  }, [identity, token, loadUsers]);

  useEffect(() => {
    if (identity && token && selectedUser) {
      void loadMessages();
    } else {
      setMessages([]);
    }
  }, [identity, token, selectedUser, loadMessages]);

  useEffect(() => {
    if (!token || !identity) return;
    const socket: Socket = io(import.meta.env.VITE_SOCKET_URL ?? api, { auth: { token } });
    socket.on("message.status_updated", () => {
      void loadUsers();
      void loadMessages();
    });
    return () => {
      socket.disconnect();
    };
  }, [token, identity, loadUsers, loadMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, selectedUserId]);

  const imagePreviewUrl = useMemo(
    () => (image ? URL.createObjectURL(image) : null),
    [image],
  );
  useEffect(() => {
    return () => {
      if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl);
    };
  }, [imagePreviewUrl]);

  async function establishSession(nextToken: string, user: Identity): Promise<void> {
    sessionStorage.setItem("access-token", nextToken);
    sessionStorage.setItem("identity", JSON.stringify(user));
    setToken(nextToken);
    setIdentity(user);
    const pair = await getOrCreateKeyPair(user.id);
    await fetch(`${api}/users/me/public-key`, {
      method: "PUT",
      headers: { "content-type": "application/json", authorization: `Bearer ${nextToken}` },
      body: JSON.stringify({ public_key: JSON.stringify(pair.publicKey) }),
    });
  }

  async function submitAuth(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setNotice("");
    try {
      if (provider === "supabase" && supabase) {
        if (registerMode) {
          const { data, error } = await supabase.auth.signUp({
            email,
            password,
            options: { data: { phone_number: phone, display_name: displayName } },
          });
          if (error) throw error;
          if (!data.session || !data.user) {
            setNotice("Check your email to confirm the account, then sign in.");
            return;
          }
          const user: Identity = { id: data.user.id, email, phoneNumber: phone, displayName };
          const response = await fetch(`${api}/auth/sync`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${data.session.access_token}`,
            },
            body: JSON.stringify({ phone_number: phone, display_name: displayName }),
          });
          if (!response.ok) throw new Error("Could not sync profile");
          await establishSession(data.session.access_token, user);
        } else {
          const { data, error } = await supabase.auth.signInWithPassword({ email, password });
          if (error || !data.session || !data.user) throw error ?? new Error("Sign-in failed");
          const phoneNumber = String(data.user.user_metadata.phone_number ?? "");
          const name = String(data.user.user_metadata.display_name ?? email);
          const user: Identity = { id: data.user.id, email, phoneNumber, displayName: name };
          const response = await fetch(`${api}/auth/sync`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${data.session.access_token}`,
            },
            body: JSON.stringify({ phone_number: phoneNumber, display_name: name }),
          });
          if (!response.ok) throw new Error("Could not sync profile");
          await establishSession(data.session.access_token, user);
        }
      } else {
        const endpoint = registerMode ? "/auth/register" : "/auth/login";
        const payload = registerMode
          ? { email, password, phone_number: phone, display_name: displayName }
          : { email, password };
        const response = await fetch(`${api}${endpoint}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? "Authentication failed");
        await establishSession(data.token, data.user as Identity);
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Authentication failed");
    } finally {
      setBusy(false);
    }
  }

  async function sendMessage(): Promise<void> {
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
      if (fileInputRef.current) fileInputRef.current.value = "";
      void loadMessages();
      void loadUsers();
      textareaRef.current?.focus();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Message failed");
    } finally {
      setBusy(false);
    }
  }

  function handleComposerKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void sendMessage();
    }
  }

  function logout(): void {
    if (supabase) void supabase.auth.signOut();
    sessionStorage.removeItem("access-token");
    sessionStorage.removeItem("identity");
    setToken("");
    setIdentity(null);
    setUsers([]);
    setSelectedUserId(null);
    setMessages([]);
    setNotice("");
  }

  // Auth screen (WhatsApp dark theme)
  if (!identity || !token) {
    return (
      <main className="wa-wallpaper flex min-h-[100dvh] items-center justify-center p-4">
        <section className="w-full max-w-[420px] rounded-2xl border border-[#2a3942] bg-[#202c33] p-7 shadow-2xl">
          <div className="mb-6 flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#00a884] text-[#111b21]">
              <IconLock className="h-5 w-5" />
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#00a884]">
                Async Messaging
              </p>
              <h1 className="text-xl font-semibold text-[#e9edef]">
                {registerMode ? "Create your account" : "Sign in to chat"}
              </h1>
            </div>
          </div>

          <p className="mb-5 text-sm text-[#8696a0]">
            End-to-end encrypted messages, delivered asynchronously in real time.
          </p>

          <form onSubmit={(event) => void submitAuth(event)} className="space-y-4">
            <label className="block text-xs font-medium text-[#aebac1]">
              Email
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com"
                required
                className="mt-1.5 w-full rounded-lg border border-[#2a3942] bg-[#2a3942] px-3.5 py-2.5 text-sm text-[#e9edef] placeholder-[#8696a0] focus:border-[#00a884] focus:outline-none"
              />
            </label>

            <label className="block text-xs font-medium text-[#aebac1]">
              Password
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                minLength={8}
                placeholder="Minimum 8 characters"
                required
                className="mt-1.5 w-full rounded-lg border border-[#2a3942] bg-[#2a3942] px-3.5 py-2.5 text-sm text-[#e9edef] placeholder-[#8696a0] focus:border-[#00a884] focus:outline-none"
              />
            </label>

            {registerMode && (
              <>
                <label className="block text-xs font-medium text-[#aebac1]">
                  Phone number
                  <input
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                    placeholder="+62 812 3456 7890"
                    required
                    className="mt-1.5 w-full rounded-lg border border-[#2a3942] bg-[#2a3942] px-3.5 py-2.5 text-sm text-[#e9edef] placeholder-[#8696a0] focus:border-[#00a884] focus:outline-none"
                  />
                </label>

                <label className="block text-xs font-medium text-[#aebac1]">
                  Display name
                  <input
                    value={displayName}
                    onChange={(event) => setDisplayName(event.target.value)}
                    placeholder="Your name"
                    required
                    className="mt-1.5 w-full rounded-lg border border-[#2a3942] bg-[#2a3942] px-3.5 py-2.5 text-sm text-[#e9edef] placeholder-[#8696a0] focus:border-[#00a884] focus:outline-none"
                  />
                </label>
              </>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-[#00a884] px-4 py-2.5 text-sm font-semibold text-[#111b21] transition hover:bg-[#06cf9c] disabled:cursor-wait disabled:opacity-60"
            >
              {busy ? "Please wait…" : registerMode ? "Create account" : "Sign in"}
            </button>
          </form>

          <button
            type="button"
            onClick={() => {
              setRegisterMode(!registerMode);
              setNotice("");
            }}
            className="mt-4 w-full text-center text-sm font-medium text-[#00a884] hover:underline"
          >
            {registerMode ? "Already registered? Sign in" : "New here? Create an account"}
          </button>

          {notice && (
            <p className="mt-4 rounded-lg border border-[#f15c6d]/30 bg-[#f15c6d]/10 px-3 py-2 text-xs text-[#f899a4]">
              {notice}
            </p>
          )}
        </section>
      </main>
    );
  }

  const currentName = identity.displayName ?? identity.display_name ?? identity.email;
  const currentPhone = identity.phoneNumber ?? identity.phone_number ?? "";

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-[#111b21] text-[#e9edef]">
      {/* Left sidebar: user directory & chats */}
      <aside
        className={`${
          selectedUser ? "hidden md:flex" : "flex"
        } w-full shrink-0 flex-col border-r border-[#222d34] bg-[#111b21] md:w-[340px] lg:w-[380px]`}
      >
        {/* Sidebar header */}
        <header className="flex h-16 shrink-0 items-center justify-between gap-3 bg-[#202c33] px-4">
          <div className="flex min-w-0 items-center gap-3">
            <Avatar name={currentName} seed={identity.id} size="sm" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-[#e9edef]">{currentName}</p>
              {currentPhone && (
                <p className="truncate text-xs text-[#8696a0]">{currentPhone}</p>
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => void loadUsers()}
              title="Refresh users"
              aria-label="Refresh users"
              className="rounded-full p-2 text-[#aebac1] transition hover:bg-[#2a3942] hover:text-[#e9edef]"
            >
              <IconRefresh className={`h-5 w-5 ${loadingUsers ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={logout}
              title="Sign out"
              aria-label="Sign out"
              className="rounded-full p-2 text-[#aebac1] transition hover:bg-[#2a3942] hover:text-[#f15c6d]"
            >
              <IconLogout className="h-5 w-5" />
            </button>
          </div>
        </header>

        {/* Search input */}
        <div className="border-b border-[#222d34] px-3 py-2">
          <div className="flex items-center gap-3 rounded-lg bg-[#202c33] px-3 py-2">
            <IconSearch className="h-4 w-4 shrink-0 text-[#8696a0]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search users by name or phone"
              aria-label="Search users"
              className="w-full bg-transparent text-sm text-[#e9edef] placeholder-[#8696a0] focus:outline-none"
            />
          </div>
        </div>

        {/* User list */}
        <div className="wa-scroll flex-1 overflow-y-auto">
          {filteredUsers.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center px-6 text-center text-sm text-[#8696a0]">
              <p>{loadingUsers ? "Loading users…" : "No other users found."}</p>
              {!loadingUsers && users.length === 0 && (
                <p className="mt-1 text-xs">
                  Register a second account to start messaging.
                </p>
              )}
            </div>
          ) : (
            filteredUsers.map((user) => {
              const isSelected = user.id === selectedUserId;
              const isLastFromMe = user.last_message_sender_id === identity.id;
              const unreadCount = getUnreadCount(user);
              const previewText = user.last_message_preview
                ? user.last_message_preview.replace(/\s+/g, " ").trim()
                : user.last_message_has_attachment
                  ? "Photo"
                  : user.last_message_at
                    ? "Encrypted message"
                    : user.phone_number || "Ready to chat";
              return (
                <button
                  key={user.id}
                  type="button"
                  onClick={() => {
                    setSelectedUserId(user.id);
                    void markConversationRead(user.id);
                    setNotice("");
                  }}
                  className={`flex w-full items-center gap-3 px-3.5 py-3 text-left transition ${
                    isSelected ? "bg-[#2a3942]" : "hover:bg-[#202c33]"
                  }`}
                >
                  <Avatar name={user.display_name || user.phone_number} seed={user.id} />
                  <div className="min-w-0 flex-1 border-b border-[#222d34] pb-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <span
                        className={`truncate text-[15px] ${
                          unreadCount > 0 ? "font-semibold text-[#e9edef]" : "font-medium text-[#e9edef]"
                        }`}
                      >
                        {user.display_name || user.phone_number || "Unnamed user"}
                      </span>
                      {user.last_message_at && (
                        <span
                          className={`shrink-0 text-[11px] ${
                            unreadCount > 0 ? "font-semibold text-[#00a884]" : "text-[#8696a0]"
                          }`}
                        >
                          {formatSidebarTime(user.last_message_at)}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-1 items-center gap-1.5">
                        {user.last_message_at && isLastFromMe && user.last_message_status && (
                          <StatusTick status={user.last_message_status} />
                        )}
                        {user.last_message_at && user.last_message_has_attachment && (
                          <IconImage className="h-3.5 w-3.5 shrink-0 text-[#8696a0]" />
                        )}
                        {user.has_public_key || user.last_message_at ? (
                          <span
                            className={`truncate text-[13px] ${
                              unreadCount > 0 ? "font-medium text-[#e9edef]" : "text-[#8696a0]"
                            }`}
                          >
                            {previewText}
                          </span>
                        ) : (
                          <span className="truncate text-[12px] text-[#d49a3a]">
                            Encryption key not set up yet
                          </span>
                        )}
                      </div>
                      {unreadCount > 0 && (
                        <span className="flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-[#00a884] px-1.5 text-[11px] font-bold leading-none text-[#111b21]">
                          {unreadCount > 99 ? "99+" : unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Right panel: active conversation */}
      <section
        className={`${
          selectedUser ? "flex" : "hidden md:flex"
        } min-w-0 flex-1 flex-col bg-[#0b141a]`}
      >
        {!selectedUser ? (
          <div className="wa-wallpaper flex flex-1 flex-col items-center justify-center px-6 text-center">
            <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-[#202c33] text-[#00a884]">
              <IconLock className="h-7 w-7" />
            </div>
            <h1 className="text-2xl font-light text-[#e9edef]">Async Messaging</h1>
            <p className="mt-2 max-w-sm text-sm text-[#8696a0]">
              Select a user from the left panel to send and receive live messages.
            </p>
            <div className="mt-8 flex items-center gap-1.5 text-xs text-[#667781]">
              <IconLock className="h-3.5 w-3.5" />
              <span>End-to-end encrypted in your browser</span>
            </div>
          </div>
        ) : (
          <>
            {/* Chat header */}
            <header className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-[#222d34] bg-[#202c33] px-3 md:px-4">
              <div className="flex min-w-0 items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setSelectedUserId(null)}
                  aria-label="Back to chats"
                  className="rounded-full p-1.5 text-[#aebac1] transition hover:bg-[#2a3942] md:hidden"
                >
                  <IconArrowLeft className="h-5 w-5" />
                </button>
                <Avatar
                  name={selectedUser.display_name || selectedUser.phone_number}
                  seed={selectedUser.id}
                  size="sm"
                />
                <div className="min-w-0">
                  <p className="truncate text-[15px] font-medium text-[#e9edef]">
                    {selectedUser.display_name || selectedUser.phone_number}
                  </p>
                  <p className="flex items-center gap-1 truncate text-xs text-[#8696a0]">
                    {selectedUser.has_public_key ? (
                      <>
                        <IconLock className="h-3 w-3 shrink-0 text-[#00a884]" />
                        <span className="truncate">{selectedUser.phone_number} · Encrypted</span>
                      </>
                    ) : (
                      <span className="truncate text-[#d49a3a]">
                        Waiting for receiver encryption setup
                      </span>
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadMessages()}
                title="Reload messages"
                aria-label="Reload messages"
                className="rounded-full p-2 text-[#aebac1] transition hover:bg-[#2a3942] hover:text-[#e9edef]"
              >
                <IconRefresh className={`h-5 w-5 ${loadingMessages ? "animate-spin" : ""}`} />
              </button>
            </header>

            {/* Notice banner */}
            {notice && (
              <div className="flex items-center justify-between gap-2 bg-[#2a3942] px-4 py-2 text-xs text-[#f899a4]">
                <span className="truncate">{notice}</span>
                <button
                  type="button"
                  onClick={() => setNotice("")}
                  aria-label="Dismiss notice"
                  className="rounded p-0.5 text-[#aebac1] hover:text-[#e9edef]"
                >
                  <IconX className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Message list */}
            <div className="wa-wallpaper wa-scroll flex-1 overflow-y-auto px-4 py-4 md:px-10 lg:px-16">
              {messages.length === 0 ? (
                <div className="mx-auto mt-8 max-w-md rounded-lg bg-[#182229]/95 px-4 py-3 text-center text-xs text-[#8696a0] shadow">
                  <span className="inline-flex items-center gap-1.5 text-[#ffd279]">
                    <IconLock className="h-3 w-3" />
                    Messages are end-to-end encrypted.
                  </span>
                  <p className="mt-1">
                    {loadingMessages
                      ? "Loading conversation…"
                      : "Say hello to start this conversation."}
                  </p>
                </div>
              ) : (
                <div className="mx-auto flex max-w-4xl flex-col gap-1.5">
                  {messages.map((message) => {
                    const isMine = message.sender_id === identity.id;
                    return (
                      <div
                        key={message.id}
                        className={`flex ${isMine ? "justify-end" : "justify-start"}`}
                      >
                        <article
                          className={`${
                            isMine ? "wa-bubble-out mr-2" : "wa-bubble-in ml-2"
                          } max-w-[85%] px-3 py-2 shadow-sm sm:max-w-[70%] md:max-w-[65%]`}
                        >
                          {message.attachment_data && (
                            <img
                              src={message.attachment_data}
                              alt="Message attachment"
                              className="mb-1.5 max-h-72 w-full rounded-md object-contain bg-[#111b21]/50"
                            />
                          )}
                          <div className="flex flex-wrap items-end justify-end gap-x-3 gap-y-0.5">
                            <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-[14.2px] leading-[1.35]">
                              {message.plaintext ?? "Encrypted message"}
                            </p>
                            <span className="flex shrink-0 items-center gap-1 text-[11px] leading-none text-[#ffffff99]">
                              <span>{formatTime(message.created_at)}</span>
                              {isMine && <StatusTick status={message.status} />}
                            </span>
                          </div>
                          {isMine && message.status === "failed" && (
                            <p className="mt-1 text-[11px] text-[#f899a4]">
                              Delivery failed
                            </p>
                          )}
                        </article>
                      </div>
                    );
                  })}
                  <div ref={bottomRef} />
                </div>
              )}
            </div>

            {/* Attachment preview */}
            {image && imagePreviewUrl && (
              <div className="flex items-center gap-3 border-t border-[#222d34] bg-[#182229] px-4 py-2">
                <img
                  src={imagePreviewUrl}
                  alt="Selected attachment preview"
                  className="h-12 w-12 rounded-md object-cover"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-[#e9edef]">{image.name}</p>
                  <p className="text-[11px] text-[#8696a0]">
                    {(image.size / 1024).toFixed(1)} KB
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setImage(null);
                    if (fileInputRef.current) fileInputRef.current.value = "";
                  }}
                  aria-label="Remove attachment"
                  className="rounded-full p-1.5 text-[#aebac1] hover:bg-[#2a3942] hover:text-[#e9edef]"
                >
                  <IconX className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Composer bar */}
            <footer className="flex shrink-0 items-end gap-2 bg-[#202c33] px-3 py-2.5 md:px-4">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(event) => setImage(event.target.files?.[0] ?? null)}
                className="hidden"
                aria-label="Attach image"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="Attach image"
                aria-label="Attach image"
                disabled={!selectedUser.has_public_key}
                className="mb-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#aebac1] transition hover:bg-[#2a3942] hover:text-[#e9edef] disabled:opacity-40"
              >
                <IconPaperclip className="h-5 w-5" />
              </button>

              <textarea
                ref={textareaRef}
                value={body}
                onChange={(event) => setBody(event.target.value)}
                onKeyDown={handleComposerKeyDown}
                rows={1}
                placeholder={
                  selectedUser.has_public_key
                    ? "Type a message"
                    : "Waiting for receiver to log in and set up encryption"
                }
                disabled={!selectedUser.has_public_key}
                className="max-h-32 min-h-[42px] flex-1 resize-none rounded-full bg-[#2a3942] px-4 py-2.5 text-[15px] leading-snug text-[#e9edef] placeholder-[#8696a0] focus:outline-none disabled:opacity-50"
              />

              <button
                type="button"
                onClick={() => void sendMessage()}
                disabled={busy || !body.trim() || !selectedUser.has_public_key}
                title="Send message"
                aria-label="Send message"
                className="mb-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#00a884] text-[#111b21] transition hover:bg-[#06cf9c] disabled:cursor-not-allowed disabled:bg-[#2a3942] disabled:text-[#8696a0]"
              >
                <IconSend className="h-5 w-5" />
              </button>
            </footer>
          </>
        )}
      </section>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
