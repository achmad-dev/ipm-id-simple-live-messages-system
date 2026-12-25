import {
  createContext,
  useCallback,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { apiUrl, authProvider, supabase } from "../lib/config";
import { getOrCreateKeyPair } from "../lib/crypto";
import type { Identity } from "../types/chat";

export type AuthSubmitInput = {
  mode: "login" | "register";
  email: string;
  password: string;
  phone?: string;
  displayName?: string;
};

export type AuthContextValue = {
  identity: Identity | null;
  initializing: boolean;
  apiCall: (path: string, init?: RequestInit) => Promise<unknown>;
  submitAuth: (input: AuthSubmitInput) => Promise<string | null>;
  logout: () => Promise<void>;
};

export const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [initializing, setInitializing] = useState(true);

  const refreshSession = useCallback(async (): Promise<boolean> => {
    if (authProvider === "supabase" && supabase) {
      const { data } = await supabase.auth.refreshSession();
      if (!data.session) return false;
      const response = await fetch(`${apiUrl}/auth/sync`, {
        method: "POST",
        credentials: "include",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${data.session.access_token}`,
        },
        body: JSON.stringify({
          phone_number: String(data.session.user.user_metadata.phone_number ?? ""),
          display_name: String(data.session.user.user_metadata.display_name ?? data.session.user.email ?? ""),
          refresh_token: data.session.refresh_token,
        }),
      });
      return response.ok;
    }

    const response = await fetch(`${apiUrl}/auth/refresh`, {
      method: "POST",
      credentials: "include",
    });
    return response.ok;
  }, []);

  const apiCall = useCallback(
    async (path: string, init: RequestInit = {}): Promise<unknown> => {
      const doFetch = () => fetch(`${apiUrl}${path}`, { ...init, credentials: "include" });
      let response = await doFetch();
      if (response.status === 401 && (await refreshSession())) {
        response = await doFetch();
      }
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error((data as { error?: string }).error ?? `Request failed (${response.status})`);
      }
      return data;
    },
    [refreshSession],
  );

  const uploadPublicKey = useCallback(async (userId: string) => {
    const pair = await getOrCreateKeyPair(userId);
    await fetch(`${apiUrl}/users/me/public-key`, {
      method: "PUT",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ public_key: JSON.stringify(pair.publicKey) }),
    });
  }, []);

  // Restore session from HttpOnly cookies on initial load
  useEffect(() => {
    let active = true;
    async function restore() {
      try {
        let response = await fetch(`${apiUrl}/auth/me`, { credentials: "include" });
        if (response.status === 401 && (await refreshSession())) {
          response = await fetch(`${apiUrl}/auth/me`, { credentials: "include" });
        }
        if (response.ok) {
          const data = (await response.json()) as { user: Identity };
          if (active && data.user) {
            await uploadPublicKey(data.user.id);
            if (active) setIdentity(data.user);
          }
        }
      } catch {
        // Stay signed out if session restore fails
      } finally {
        if (active) setInitializing(false);
      }
    }
    void restore();
    return () => {
      active = false;
    };
  }, [refreshSession, uploadPublicKey]);

  const submitAuth = useCallback(
    async (input: AuthSubmitInput): Promise<string | null> => {
      if (authProvider === "supabase" && supabase) {
        if (input.mode === "register") {
          const { data, error } = await supabase.auth.signUp({
            email: input.email,
            password: input.password,
            options: {
              data: { phone_number: input.phone ?? "", display_name: input.displayName ?? "" },
            },
          });
          if (error) throw error;
          if (!data.session || !data.user) {
            return "Check your email to confirm the account, then sign in.";
          }
          const user: Identity = {
            id: data.user.id,
            email: input.email,
            phoneNumber: input.phone,
            displayName: input.displayName,
          };
          const syncRes = await fetch(`${apiUrl}/auth/sync`, {
            method: "POST",
            credentials: "include",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${data.session.access_token}`,
            },
            body: JSON.stringify({
              phone_number: input.phone ?? "",
              display_name: input.displayName ?? "",
              refresh_token: data.session.refresh_token,
            }),
          });
          if (!syncRes.ok) throw new Error("Could not sync profile");
          await uploadPublicKey(user.id);
          setIdentity(user);
          return null;
        }

        const { data, error } = await supabase.auth.signInWithPassword({
          email: input.email,
          password: input.password,
        });
        if (error || !data.session || !data.user) throw error ?? new Error("Sign-in failed");
        const phoneNumber = String(data.user.user_metadata.phone_number ?? "");
        const displayName = String(data.user.user_metadata.display_name ?? input.email);
        const user: Identity = { id: data.user.id, email: input.email, phoneNumber, displayName };
        const syncRes = await fetch(`${apiUrl}/auth/sync`, {
          method: "POST",
          credentials: "include",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${data.session.access_token}`,
          },
          body: JSON.stringify({
            phone_number: phoneNumber,
            display_name: displayName,
            refresh_token: data.session.refresh_token,
          }),
        });
        if (!syncRes.ok) throw new Error("Could not sync profile");
        await uploadPublicKey(user.id);
        setIdentity(user);
        return null;
      }

      const endpoint = input.mode === "register" ? "/auth/register" : "/auth/login";
      const payload =
        input.mode === "register"
          ? {
              email: input.email,
              password: input.password,
              phone_number: input.phone ?? "",
              display_name: input.displayName ?? "",
            }
          : { email: input.email, password: input.password };
      const response = await fetch(`${apiUrl}${endpoint}`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error((data as { error?: string }).error ?? "Authentication failed");
      }
      const user = (data as { user: Identity }).user;
      await uploadPublicKey(user.id);
      setIdentity(user);
      return null;
    },
    [uploadPublicKey],
  );

  const logout = useCallback(async () => {
    try {
      if (supabase) await supabase.auth.signOut();
      await fetch(`${apiUrl}/auth/logout`, {
        method: "POST",
        credentials: "include",
      });
    } finally {
      setIdentity(null);
      document.title = "Messaging Dashboard";
    }
  }, []);

  return (
    <AuthContext.Provider value={{ identity, initializing, apiCall, submitAuth, logout }}>
      {children}
    </AuthContext.Provider>
  );
}
