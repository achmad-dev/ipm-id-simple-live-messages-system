import type React from "react";
import { useEffect, useMemo, useRef } from "react";
import { Avatar } from "../atoms/Avatar";
import {
  IconArrowLeft,
  IconLock,
  IconPaperclip,
  IconRefresh,
  IconSend,
} from "../atoms/Icons";
import { AttachmentPreview } from "../molecules/AttachmentPreview";
import { MessageBubble } from "../molecules/MessageBubble";
import { NoticeBanner } from "../molecules/NoticeBanner";
import type { DirectoryUser, Message } from "../../types/chat";

type ChatPanelProps = {
  currentUserId: string;
  selectedUser: DirectoryUser | null;
  messages: Message[];
  loadingMessages: boolean;
  body: string;
  image: File | null;
  busy: boolean;
  notice: string;
  onBack: () => void;
  onReload: () => void;
  onDismissNotice: () => void;
  onBodyChange: (value: string) => void;
  onImageChange: (file: File | null) => void;
  onSend: () => void;
};

export function ChatPanel({
  currentUserId,
  selectedUser,
  messages,
  loadingMessages,
  body,
  image,
  busy,
  notice,
  onBack,
  onReload,
  onDismissNotice,
  onBodyChange,
  onImageChange,
  onSend,
}: ChatPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const imagePreviewUrl = useMemo(
    () => (image ? URL.createObjectURL(image) : null),
    [image],
  );
  useEffect(() => {
    return () => {
      if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl);
    };
  }, [imagePreviewUrl]);

  useEffect(() => {
    if (!selectedUser?.id || messages.length === 0) return;
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, selectedUser?.id]);

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      onSend();
      textareaRef.current?.focus();
    }
  }

  function handleClearImage(): void {
    onImageChange(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  if (!selectedUser) {
    return (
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
    );
  }

  return (
    <>
      <header className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-[#222d34] bg-[#202c33] px-3 md:px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onBack}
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
          onClick={onReload}
          title="Reload messages"
          aria-label="Reload messages"
          className="rounded-full p-2 text-[#aebac1] transition hover:bg-[#2a3942] hover:text-[#e9edef]"
        >
          <IconRefresh className={`h-5 w-5 ${loadingMessages ? "animate-spin" : ""}`} />
        </button>
      </header>

      <NoticeBanner message={notice} onDismiss={onDismissNotice} />

      <div className="wa-wallpaper wa-scroll flex-1 overflow-y-auto px-3 py-3 md:px-6 lg:px-8">
        {messages.length === 0 ? (
          <div className="mx-auto mt-8 max-w-md rounded-lg bg-[#182229]/95 px-4 py-3 text-center text-xs text-[#8696a0] shadow">
            <span className="inline-flex items-center gap-1.5 text-[#ffd279]">
              <IconLock className="h-3 w-3" />
              Messages are end-to-end encrypted.
            </span>
            <p className="mt-1">
              {loadingMessages ? "Loading conversation…" : "Say hello to start this conversation."}
            </p>
          </div>
        ) : (
          <div className="flex w-full flex-col gap-1.5">
            {messages.map((message) => (
              <MessageBubble
                key={message.id}
                message={message}
                isMine={message.sender_id === currentUserId}
              />
            ))}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      {image && imagePreviewUrl && (
        <AttachmentPreview file={image} previewUrl={imagePreviewUrl} onRemove={handleClearImage} />
      )}

      <footer className="flex shrink-0 items-end gap-2 bg-[#202c33] px-3 py-2.5 md:px-4">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={(event) => onImageChange(event.target.files?.[0] ?? null)}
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
          onChange={(event) => onBodyChange(event.target.value)}
          onKeyDown={handleKeyDown}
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
          onClick={onSend}
          disabled={busy || !body.trim() || !selectedUser.has_public_key}
          title="Send message"
          aria-label="Send message"
          className="mb-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#00a884] text-[#111b21] transition hover:bg-[#06cf9c] disabled:cursor-not-allowed disabled:bg-[#2a3942] disabled:text-[#8696a0]"
        >
          <IconSend className="h-5 w-5" />
        </button>
      </footer>
    </>
  );
}
