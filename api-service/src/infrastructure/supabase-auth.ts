export interface SupabaseAuthSession {
  accessToken: string;
  refreshToken: string;
  user: {
    id: string;
    email: string;
    phoneNumber?: string;
    displayName?: string;
  };
}

function getSupabaseConfig(): { url: string; publishableKey: string } {
  const url = process.env.SUPABASE_URL?.replace(/\/+$/, "");
  const publishableKey =
    process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY;
  if (!url || !publishableKey) {
    throw Object.assign(
      new Error("SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY must be configured on the backend"),
      { statusCode: 500 },
    );
  }
  return { url, publishableKey };
}

function mapUser(raw: {
  id: string;
  email?: string;
  user_metadata?: Record<string, unknown>;
}) {
  return {
    id: raw.id,
    email: raw.email ?? "",
    phoneNumber:
      typeof raw.user_metadata?.phone_number === "string"
        ? raw.user_metadata.phone_number
        : undefined,
    displayName:
      typeof raw.user_metadata?.display_name === "string"
        ? raw.user_metadata.display_name
        : undefined,
  };
}

function extractErrorMessage(data: Record<string, unknown>, fallback: string): string {
  return (
    (typeof data.msg === "string" && data.msg) ||
    (typeof data.error_description === "string" && data.error_description) ||
    (typeof data.error === "string" && data.error) ||
    fallback
  );
}

export async function supabaseSignUp(
  email: string,
  password: string,
  phoneNumber: string,
  displayName: string,
): Promise<{ session: SupabaseAuthSession | null; user: SupabaseAuthSession["user"] }> {
  const { url, publishableKey } = getSupabaseConfig();
  const response = await fetch(`${url}/auth/v1/signup`, {
    method: "POST",
    headers: { apikey: publishableKey, "content-type": "application/json" },
    body: JSON.stringify({
      email,
      password,
      data: { phone_number: phoneNumber, display_name: displayName },
    }),
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw Object.assign(
      new Error(extractErrorMessage(data, "Supabase sign-up failed")),
      { statusCode: response.status >= 400 && response.status < 500 ? response.status : 502 },
    );
  }

  const rawUser = (data.user ?? data) as {
    id: string;
    email?: string;
    user_metadata?: Record<string, unknown>;
  };
  const user = mapUser(rawUser);
  if (typeof data.access_token === "string" && typeof data.refresh_token === "string") {
    return {
      session: { accessToken: data.access_token, refreshToken: data.refresh_token, user },
      user,
    };
  }
  return { session: null, user };
}

export async function supabaseSignIn(
  email: string,
  password: string,
): Promise<SupabaseAuthSession> {
  const { url, publishableKey } = getSupabaseConfig();
  const response = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: publishableKey, "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok || typeof data.access_token !== "string" || typeof data.refresh_token !== "string") {
    throw Object.assign(
      new Error(extractErrorMessage(data, "Invalid email or password")),
      { statusCode: 401 },
    );
  }

  const user = mapUser(
    data.user as { id: string; email?: string; user_metadata?: Record<string, unknown> },
  );
  return { accessToken: data.access_token, refreshToken: data.refresh_token, user };
}

export async function supabaseRefresh(refreshToken: string): Promise<SupabaseAuthSession> {
  const { url, publishableKey } = getSupabaseConfig();
  const response = await fetch(`${url}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST",
    headers: { apikey: publishableKey, "content-type": "application/json" },
    body: JSON.stringify({ refresh_token: refreshToken }),
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok || typeof data.access_token !== "string" || typeof data.refresh_token !== "string") {
    throw Object.assign(new Error("Invalid or expired refresh token"), { statusCode: 401 });
  }

  const user = mapUser(
    data.user as { id: string; email?: string; user_metadata?: Record<string, unknown> },
  );
  return { accessToken: data.access_token, refreshToken: data.refresh_token, user };
}
