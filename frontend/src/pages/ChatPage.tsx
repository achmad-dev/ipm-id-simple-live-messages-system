import { ChatPanel } from "../components/organisms/ChatPanel";
import { ChatSidebar } from "../components/organisms/ChatSidebar";
import { ChatLayout } from "../components/templates/ChatLayout";
import { useAuth } from "../hooks/useAuth";
import { useChat } from "../hooks/useChat";

export function ChatPage() {
  const { identity, logout } = useAuth();
  const {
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
  } = useChat();

  if (!identity) return null;

  return (
    <ChatLayout
      hasSelectedChat={Boolean(selectedUser)}
      sidebar={
        <ChatSidebar
          identity={identity}
          users={filteredUsers}
          totalUserCount={users.length}
          selectedUserId={selectedUserId}
          searchQuery={searchQuery}
          loadingUsers={loadingUsers}
          onSearchChange={setSearchQuery}
          onSelectUser={(user) => selectUser(user)}
          onRefresh={() => void loadUsers()}
          onLogout={() => void logout()}
        />
      }
      content={
        <ChatPanel
          currentUserId={identity.id}
          selectedUser={selectedUser}
          messages={messages}
          loadingMessages={loadingMessages}
          body={body}
          image={image}
          busy={busy}
          notice={notice}
          onBack={() => selectUser(null)}
          onReload={() => void loadMessages()}
          onDismissNotice={() => setNotice("")}
          onBodyChange={setBody}
          onImageChange={setImage}
          onSend={() => void sendMessage()}
        />
      }
    />
  );
}
