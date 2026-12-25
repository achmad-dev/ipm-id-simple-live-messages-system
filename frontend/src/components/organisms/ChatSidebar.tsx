import { Avatar } from "../atoms/Avatar";
import { IconLogout, IconRefresh } from "../atoms/Icons";
import { ChatListItem } from "../molecules/ChatListItem";
import { SearchBar } from "../molecules/SearchBar";
import type { DirectoryUser, Identity } from "../../types/chat";

type ChatSidebarProps = {
  identity: Identity;
  users: DirectoryUser[];
  totalUserCount: number;
  selectedUserId: string | null;
  searchQuery: string;
  loadingUsers: boolean;
  onSearchChange: (value: string) => void;
  onSelectUser: (user: DirectoryUser) => void;
  onRefresh: () => void;
  onLogout: () => void;
};

export function ChatSidebar({
  identity,
  users,
  totalUserCount,
  selectedUserId,
  searchQuery,
  loadingUsers,
  onSearchChange,
  onSelectUser,
  onRefresh,
  onLogout,
}: ChatSidebarProps) {
  const currentName = identity.displayName ?? identity.display_name ?? identity.email;
  const currentPhone = identity.phoneNumber ?? identity.phone_number ?? "";

  return (
    <>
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
            onClick={onRefresh}
            title="Refresh users"
            aria-label="Refresh users"
            className="rounded-full p-2 text-[#aebac1] transition hover:bg-[#2a3942] hover:text-[#e9edef]"
          >
            <IconRefresh className={`h-5 w-5 ${loadingUsers ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={onLogout}
            title="Sign out"
            aria-label="Sign out"
            className="rounded-full p-2 text-[#aebac1] transition hover:bg-[#2a3942] hover:text-[#f15c6d]"
          >
            <IconLogout className="h-5 w-5" />
          </button>
        </div>
      </header>

      <SearchBar value={searchQuery} onChange={onSearchChange} />

      <div className="wa-scroll flex-1 overflow-y-auto">
        {users.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center text-sm text-[#8696a0]">
            <p>{loadingUsers ? "Loading users…" : "No other users found."}</p>
            {!loadingUsers && totalUserCount === 0 && (
              <p className="mt-1 text-xs">Register a second account to start messaging.</p>
            )}
          </div>
        ) : (
          users.map((user) => (
            <ChatListItem
              key={user.id}
              user={user}
              isSelected={user.id === selectedUserId}
              isLastFromMe={user.last_message_sender_id === identity.id}
              unreadCount={user.id === selectedUserId ? 0 : user.unread_count}
              onSelect={() => onSelectUser(user)}
            />
          ))
        )}
      </div>
    </>
  );
}
