import type React from "react";
import { IconLock } from "../atoms/Icons";

type AuthCardProps = {
  registerMode: boolean;
  email: string;
  password: string;
  phone: string;
  displayName: string;
  busy: boolean;
  notice: string;
  onEmailChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onPhoneChange: (value: string) => void;
  onDisplayNameChange: (value: string) => void;
  onSubmit: (event: React.FormEvent) => void;
  onToggleMode: () => void;
};

export function AuthCard({
  registerMode,
  email,
  password,
  phone,
  displayName,
  busy,
  notice,
  onEmailChange,
  onPasswordChange,
  onPhoneChange,
  onDisplayNameChange,
  onSubmit,
  onToggleMode,
}: AuthCardProps) {
  return (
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

      <form onSubmit={onSubmit} className="space-y-4">
        <label className="block text-xs font-medium text-[#aebac1]">
          Email
          <input
            type="email"
            value={email}
            onChange={(event) => onEmailChange(event.target.value)}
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
            onChange={(event) => onPasswordChange(event.target.value)}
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
                onChange={(event) => onPhoneChange(event.target.value)}
                placeholder="+62 812 3456 7890"
                required
                className="mt-1.5 w-full rounded-lg border border-[#2a3942] bg-[#2a3942] px-3.5 py-2.5 text-sm text-[#e9edef] placeholder-[#8696a0] focus:border-[#00a884] focus:outline-none"
              />
            </label>

            <label className="block text-xs font-medium text-[#aebac1]">
              Display name
              <input
                value={displayName}
                onChange={(event) => onDisplayNameChange(event.target.value)}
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
        onClick={onToggleMode}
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
  );
}
