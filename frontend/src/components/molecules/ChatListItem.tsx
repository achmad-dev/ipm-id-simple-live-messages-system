import { Avatar } from "../atoms/Avatar";
import { IconImage, StatusTick } from "../atoms/Icons";
import { UnreadBadge } from "../atoms/UnreadBadge";
import { formatSidebarTime } from "../../lib/format";
import type { DirectoryUser } from "../../types/chat";

export function ChatListItem({
  user,
  isSelected,
  isLastFromMe,
  unreadCount,
  onSelect,
}: {
  user: DirectoryUser;
  isSelected: boolean;
  isLastFromMe: boolean;
  unreadCount: number;
  onSelect: () => void;
}) {
  const previewText = user.last_message_preview
    ? user.last_message_preview.replace(/\s+/g, " ").trim()
    : user.last_message_has_attachment
      ? "Photo"
      : user.last_message_at
        ? "Encrypted message"
        : user.phone_number || "Ready to chat";

  return (
    <button
      type="button"
      onClick={onSelect}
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
          <UnreadBadge count={unreadCount} />
        </div>
      </div>
    </button>
  );
}
