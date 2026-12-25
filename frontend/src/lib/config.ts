import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const apiUrl = import.meta.env.VITE_API_URL ?? "http://localhost:3001";
export const socketUrl = import.meta.env.VITE_SOCKET_URL ?? apiUrl;
export const authProvider = import.meta.env.VITE_AUTH_PROVIDER ?? "local";

export const supabase: SupabaseClient | undefined =
  authProvider === "supabase" &&
  import.meta.env.VITE_SUPABASE_URL &&
  import.meta.env.VITE_SUPABASE_ANON_KEY
    ? createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY)
    : undefined;
