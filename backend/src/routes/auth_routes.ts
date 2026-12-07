import { Router } from "express";
import {
  read_email,
  read_json_body,
  read_login,
  read_new_password,
  read_nickname,
  read_password,
} from "../auth/auth_input.ts";
import {
  create_session_token,
  delete_expired_sessions,
  delete_session,
  delete_user,
  find_password_hash,
  find_user_for_login,
  insert_session,
  insert_user,
  type user,
} from "../auth/auth_repository.ts";
import { get_dummy_hash, hash_password, verify_password } from "../auth/passwords.ts";
import { current_user, require_user } from "../auth/require_user.ts";
import type { db_client } from "../db.ts";
import { api_error } from "../errors.ts";

export function user_json(u: user) {
  return { id: u.id, nickname: u.nickname, email: u.email, created_at: u.created_at };
}

// Unique violation on users_nickname_uniq / users_email_uniq → 409 naming the field.
function as_conflict(error: unknown): api_error | null {
  const { code, constraint } = (error ?? {}) as { code?: string; constraint?: string };
  if (code !== "23505") return null;
  const field = constraint === "users_email_uniq" ? "email" : "nickname";
  return new api_error(409, "already_exists", `This ${field} is already registered.`, {
    parameter: field,
  });
}

async function start_session(db: db_client, u: user) {
  const token = create_session_token();
  const expires_at = await insert_session(db, u.id, token);
  return { user: user_json(u), token, expires_at };
}

export function create_auth_router(db: db_client): Router {
  const router = Router();
  const auth = require_user(db);

  // Registers and logs in at once, as the frontend expects.
  router.post("/auth/register", async (req, res) => {
    const body = read_json_body(req);
    const nickname = read_nickname(body);
    const email = read_email(body);
    const password = read_new_password(body);

    let created: user;
    try {
      created = await insert_user(db, nickname, email, await hash_password(password));
    } catch (error) {
      throw as_conflict(error) ?? error;
    }
    res.status(201).json(await start_session(db, created));
  });

  router.post("/auth/login", async (req, res) => {
    const body = read_json_body(req);
    const login = read_login(body);
    const password = read_password(body);

    const found = await find_user_for_login(db, login);
    // Same work and the same answer for an unknown user and a wrong password.
    const valid = await verify_password(password, found?.password_hash ?? (await get_dummy_hash()));
    if (!found || !valid) {
      throw new api_error(401, "invalid_credentials", "Wrong username or password.");
    }

    await delete_expired_sessions(db, found.id);
    res.json(await start_session(db, found));
  });

  router.post("/auth/logout", auth, async (_req, res) => {
    await delete_session(db, res.locals.session_token as string);
    res.status(204).end();
  });

  router.get("/auth/me", auth, (_req, res) => {
    res.json({ user: user_json(current_user(res)) });
  });

  // Deletes the account and everything that belongs to it (#26): sessions, CVs
  // with their profiles and matches, and applications (ON DELETE CASCADE).
  // The password is asked again, so a stolen session token is not enough.
  router.delete("/auth/me", auth, async (req, res) => {
    const password = read_password(read_json_body(req));
    const user_id = current_user(res).id;

    const stored = await find_password_hash(db, user_id);
    if (!stored || !(await verify_password(password, stored))) {
      throw new api_error(401, "invalid_credentials", "Wrong password.");
    }
    await delete_user(db, user_id);
    res.status(204).end();
  });

  return router;
}
