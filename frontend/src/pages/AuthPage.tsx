import type React from "react";
import { useState } from "react";
import { AuthCard } from "../components/organisms/AuthCard";
import { useAuth } from "../hooks/useAuth";

export function AuthPage() {
  const { submitAuth } = useAuth();
  const [registerMode, setRegisterMode] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [phone, setPhone] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setNotice("");
    try {
      const message = await submitAuth({
        mode: registerMode ? "register" : "login",
        email,
        password,
        phone,
        displayName,
      });
      if (message) setNotice(message);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Authentication failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="wa-wallpaper flex min-h-[100dvh] items-center justify-center p-4">
      <AuthCard
        registerMode={registerMode}
        email={email}
        password={password}
        phone={phone}
        displayName={displayName}
        busy={busy}
        notice={notice}
        onEmailChange={setEmail}
        onPasswordChange={setPassword}
        onPhoneChange={setPhone}
        onDisplayNameChange={setDisplayName}
        onSubmit={(event) => void handleSubmit(event)}
        onToggleMode={() => {
          setRegisterMode(!registerMode);
          setNotice("");
        }}
      />
    </main>
  );
}
