import type { Request, RequestHandler, Response } from "express";
import type { db_client } from "../db.ts";
import { api_error } from "../errors.ts";
import { find_session_user, type user } from "./auth_repository.ts";

const bearer_pattern = /^Bearer ([A-Za-z0-9_-]{43})$/;

export const unauthorized = () =>
  new api_error(401, "unauthorized", "Log in to continue.");

// The session token from "Authorization: Bearer <token>", or null.
export function read_bearer_token(req: Request): string | null {
  const match = bearer_pattern.exec(req.get("Authorization")?.trim() ?? "");
  return match ? match[1]! : null;
}

// Lets the request through only with a valid, unexpired session and puts the
// user into res.locals.user. Anything else is 401, without saying why.
export function require_user(db: db_client): RequestHandler {
  return async (req, res, next) => {
    const token = read_bearer_token(req);
    const found = token ? await find_session_user(db, token) : null;
    if (!found) return next(unauthorized());
    res.locals.user = found;
    res.locals.session_token = token;
    next();
  };
}

export function current_user(res: Response): user {
  return res.locals.user as user;
}
