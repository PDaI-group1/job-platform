import type { Request } from "express";
import { api_error, invalid_parameter } from "../errors.ts";

export const nickname_pattern = /^[A-Za-z0-9_.-]{3,30}$/;
const email_pattern = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const min_password_length = 8;
export const max_password_length = 128;

export type json_body = Record<string, unknown>;

// The parsed JSON body; 400 if the request did not send a JSON object.
export function read_json_body(req: Request): json_body {
  const body: unknown = req.body;
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new api_error(400, "bad_request", "Send a JSON object with Content-Type: application/json.");
  }
  return body as json_body;
}

function read_string(body: json_body, name: string): string {
  const value = body[name];
  if (typeof value !== "string" || value === "") {
    throw invalid_parameter(name, `${name} is required`);
  }
  return value;
}

export function read_nickname(body: json_body): string {
  const nickname = read_string(body, "nickname").trim();
  if (!nickname_pattern.test(nickname)) {
    throw invalid_parameter(
      "nickname",
      "nickname must be 3–30 characters: letters, digits, '_', '.' or '-'",
    );
  }
  return nickname;
}

export function read_email(body: json_body): string {
  const email = read_string(body, "email").trim();
  if (email.length > 254 || !email_pattern.test(email)) {
    throw invalid_parameter("email", "email must be a valid email address");
  }
  return email;
}

// Not trimmed: spaces are part of the password.
export function read_new_password(body: json_body): string {
  const password = read_string(body, "password");
  if (password.length < min_password_length || password.length > max_password_length) {
    throw invalid_parameter(
      "password",
      `password must be ${min_password_length}–${max_password_length} characters`,
    );
  }
  return password;
}

// For login and confirmation: only presence and a sane length are checked, so
// the rules for new passwords can change without locking anyone out.
export function read_password(body: json_body): string {
  const password = read_string(body, "password");
  if (password.length > max_password_length) {
    throw invalid_parameter("password", `password must be at most ${max_password_length} characters`);
  }
  return password;
}

// Nickname or email.
export function read_login(body: json_body): string {
  const login = read_string(body, "nickname").trim();
  if (login.length > 254) throw invalid_parameter("nickname", "nickname is too long");
  return login;
}
