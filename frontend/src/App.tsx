import { AuthProvider } from "./contexts/AuthContext";
import { ChatProvider } from "./contexts/ChatContext";
import { useAuth } from "./hooks/useAuth";
import { AuthPage } from "./pages/AuthPage";
import { ChatPage } from "./pages/ChatPage";

function AppContent() {
  const { identity, initializing } = useAuth();

  if (initializing) {
    return (
      <main className="wa-wallpaper flex min-h-[100dvh] items-center justify-center text-sm text-[#8696a0]">
        Loading session…
      </main>
    );
  }

  if (!identity) {
    return <AuthPage />;
  }

  return (
    <ChatProvider>
      <ChatPage />
    </ChatProvider>
  );
}

export function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}
