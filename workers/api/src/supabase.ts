interface SupabaseEnv {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

function config(env: SupabaseEnv) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("SUPABASE_NOT_CONFIGURED");
  }
  return {
    url: env.SUPABASE_URL.replace(/\/$/, ""),
    key: env.SUPABASE_SERVICE_ROLE_KEY,
  };
}

export async function selectRows<T>(
  env: SupabaseEnv,
  table: string,
  filters: Record<string, string>,
): Promise<T[]> {
  const { url, key } = config(env);
  const endpoint = new URL(`${url}/rest/v1/${table}`);
  for (const [name, value] of Object.entries(filters)) endpoint.searchParams.set(name, value);
  const response = await fetch(endpoint, {
    headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json" },
  });
  if (!response.ok) throw new Error(`SUPABASE_QUERY_FAILED_${response.status}`);
  return await response.json() as T[];
}

export async function updateRows(
  env: SupabaseEnv,
  table: string,
  filters: Record<string, string>,
  values: Record<string, unknown>,
): Promise<void> {
  const { url, key } = config(env);
  const endpoint = new URL(`${url}/rest/v1/${table}`);
  for (const [name, value] of Object.entries(filters)) endpoint.searchParams.set(name, value);
  const response = await fetch(endpoint, {
    method: "PATCH",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify(values),
  });
  if (!response.ok) throw new Error(`SUPABASE_UPDATE_FAILED_${response.status}`);
}

export async function insertRow<T>(
  env: SupabaseEnv,
  table: string,
  row: Record<string, unknown>,
): Promise<T> {
  const { url, key } = config(env);
  const response = await fetch(`${url}/rest/v1/${table}`, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body: JSON.stringify(row),
  });
  if (!response.ok) throw new Error(`SUPABASE_INSERT_FAILED_${response.status}`);
  const rows = await response.json() as T[];
  if (!rows[0]) throw new Error("SUPABASE_EMPTY_INSERT");
  return rows[0];
}

export async function hashSecret(secret: string): Promise<string> {
  const bytes = new TextEncoder().encode(secret);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function createSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
