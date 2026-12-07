import { randomBytes } from "node:crypto";
import type { Express } from "express";
import request from "supertest";

// Every test user's nickname starts with this, so tests can clean up after
// themselves: DELETE FROM users WHERE nickname LIKE 'test_%' (cascades).
export const test_nickname_prefix = "test_";

export type test_user = {
  id: number;
  nickname: string;
  email: string;
  password: string;
  token: string;
  auth: { Authorization: string };
};

// Registers a made-up user and returns its session token.
export async function create_test_user(app: Express): Promise<test_user> {
  const suffix = randomBytes(6).toString("hex");
  const nickname = `${test_nickname_prefix}${suffix}`;
  const email = `${nickname}@example.com`;
  const password = `pw-${suffix}-secret`;

  const res = await request(app).post("/auth/register").send({ nickname, email, password });
  if (res.status !== 201) {
    throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return {
    id: res.body.user.id,
    nickname,
    email,
    password,
    token: res.body.token,
    auth: { Authorization: `Bearer ${res.body.token}` },
  };
}
