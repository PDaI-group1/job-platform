import { createHash, randomBytes } from "node:crypto";
import type { db_client } from "../db.ts";

export const session_days = 30;

export type user = {
  id: number;
  nickname: string;
  email: string;
  created_at: Date;
};

type user_with_hash = user & { password_hash: string };

// Fields that may leave the API. password_hash never does.
const user_columns = "id, nickname, email, created_at";

// 32 random bytes, base64url: 43 characters.
export function create_session_token(): string {
  return randomBytes(32).toString("base64url");
}

export function hash_session_token(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// Throws the PostgreSQL unique violation (23505) if the nickname or email is taken.
export async function insert_user(
  db: db_client,
  nickname: string,
  email: string,
  password_hash: string,
): Promise<user> {
  const result = await db.query<user>(
    `INSERT INTO users (nickname, email, password_hash)
     VALUES ($1, $2, $3)
     RETURNING ${user_columns}`,
    [nickname, email, password_hash],
  );
  return result.rows[0]!;
}

// The login name may be the nickname or the email; neither is case-sensitive.
// A nickname cannot contain "@", so the two never collide.
export async function find_user_for_login(
  db: db_client,
  login: string,
): Promise<user_with_hash | null> {
  const result = await db.query<user_with_hash>(
    `SELECT ${user_columns}, password_hash FROM users
     WHERE lower(nickname) = lower($1) OR lower(email) = lower($1)`,
    [login],
  );
  return result.rows[0] ?? null;
}

export async function insert_session(
  db: db_client,
  user_id: number,
  token: string,
): Promise<Date> {
  const result = await db.query<{ expires_at: Date }>(
    `INSERT INTO sessions (user_id, token_hash, expires_at)
     VALUES ($1, $2, now() + make_interval(days => $3))
     RETURNING expires_at`,
    [user_id, hash_session_token(token), session_days],
  );
  return result.rows[0]!.expires_at;
}

// Housekeeping on login: expired sessions of this user are no longer useful.
export async function delete_expired_sessions(db: db_client, user_id: number): Promise<void> {
  await db.query("DELETE FROM sessions WHERE user_id = $1 AND expires_at <= now()", [user_id]);
}

export async function find_session_user(db: db_client, token: string): Promise<user | null> {
  const result = await db.query<user>(
    `SELECT u.id, u.nickname, u.email, u.created_at
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [hash_session_token(token)],
  );
  return result.rows[0] ?? null;
}

export async function delete_session(db: db_client, token: string): Promise<void> {
  await db.query("DELETE FROM sessions WHERE token_hash = $1", [hash_session_token(token)]);
}

export async function find_password_hash(db: db_client, user_id: number): Promise<string | null> {
  const result = await db.query<{ password_hash: string }>(
    "SELECT password_hash FROM users WHERE id = $1",
    [user_id],
  );
  return result.rows[0]?.password_hash ?? null;
}

// Deletes the account. Sessions, CVs (with their profiles and matches) and
// tracked applications go with it through ON DELETE CASCADE.
export async function delete_user(db: db_client, user_id: number): Promise<boolean> {
  const result = await db.query("DELETE FROM users WHERE id = $1", [user_id]);
  return (result.rowCount ?? 0) > 0;
}
