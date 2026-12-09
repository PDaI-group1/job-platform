export type auth_user = {
  id: number;
  nickname: string;
  email: string;
  created_at: string;
};

export type auth_session = {
  user: auth_user;
  token: string;
  expires_at: string;
};

export class auth_api_error extends Error {
  readonly status: number;

  constructor(
    message: string,
    status: number,
  ) {
    super(message);
    this.name = "auth_api_error";
    this.status = status;
  }
}

function is_record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parse_user(value: unknown): auth_user {
  if (
    !is_record(value) ||
    typeof value.id !== "number" ||
    typeof value.nickname !== "string" ||
    typeof value.email !== "string" ||
    typeof value.created_at !== "string"
  ) {
    throw new Error("The authentication API returned an invalid user.");
  }

  return {
    id: value.id,
    nickname: value.nickname,
    email: value.email,
    created_at: value.created_at,
  };
}

function parse_session(value: unknown): auth_session {
  if (
    !is_record(value) ||
    typeof value.token !== "string" ||
    typeof value.expires_at !== "string"
  ) {
    throw new Error("The authentication API returned an invalid session.");
  }

  return {
    user: parse_user(value.user),
    token: value.token,
    expires_at: value.expires_at,
  };
}

function get_api_base_url() {
  const api_base_url = import.meta.env.VITE_API_BASE_URL?.trim();
  if (!api_base_url) {
    throw new Error("Set VITE_API_BASE_URL to connect to the jobs API.");
  }

  return api_base_url.replace(/\/+$/, "");
}

async function auth_request(
  path: string,
  options: RequestInit = {},
  token?: string,
) {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const response = await fetch(
    new URL(`${get_api_base_url()}${path}`),
    { ...options, headers },
  );
  if (!response.ok) {
    const body = await response.text();
    let message = `Authentication request failed (HTTP ${response.status}).`;

    if (body) {
      try {
        const parsed: unknown = JSON.parse(body);
        if (
          is_record(parsed) &&
          is_record(parsed.error) &&
          typeof parsed.error.message === "string"
        ) {
          message = parsed.error.message;
        }
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    }

    throw new auth_api_error(message, response.status);
  }

  return response;
}

async function auth_request_json(
  path: string,
  body: Record<string, string>,
) {
  const response = await auth_request(path, {
    method: "POST",
    body: JSON.stringify(body),
  });

  return parse_session(await response.json());
}

export function login(nickname: string, password: string) {
  return auth_request_json("/auth/login", { nickname, password });
}

export function register(
  nickname: string,
  email: string,
  password: string,
) {
  return auth_request_json("/auth/register", { nickname, email, password });
}

export async function get_current_user(token: string, signal?: AbortSignal) {
  const response = await auth_request(
    "/auth/me",
    { signal },
    token,
  );
  const result: unknown = await response.json();

  if (!is_record(result)) {
    throw new Error("The authentication API returned an invalid user.");
  }
  return parse_user(result.user);
}

export async function logout(token: string) {
  await auth_request("/auth/logout", { method: "POST" }, token);
}
