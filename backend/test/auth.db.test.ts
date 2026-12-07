// Accounts and sessions (#23) against the test database.
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { create_app } from "../src/app.ts";
import { hash_session_token } from "../src/auth/auth_repository.ts";
import { create_pool } from "../src/db.ts";
import { create_test_user } from "./helpers/auth.ts";
import { test_database_url, use_test_database } from "./helpers/database.ts";

describe.skipIf(!test_database_url)("accounts and sessions", () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof create_app>;

  beforeAll(() => {
    pool = create_pool(use_test_database());
    app = create_app({ db: pool, cors_origins: [] });
  });

  afterAll(async () => {
    await pool?.query("DELETE FROM users WHERE nickname LIKE 'test\\_%'");
    await pool?.end();
  });

  it("registers, logs in at once and never returns or stores the password", async () => {
    const nickname = `test_${Date.now()}`;
    const res = await request(app)
      .post("/auth/register")
      .send({ nickname, email: `${nickname}@example.com`, password: "a good password" });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      user: { id: expect.any(Number), nickname, email: `${nickname}@example.com`, created_at: expect.any(String) },
      token: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      expires_at: expect.any(String),
    });
    expect(JSON.stringify(res.body)).not.toContain("a good password");

    const stored = (await pool.query("SELECT password_hash FROM users WHERE id = $1", [res.body.user.id])).rows[0];
    expect(stored.password_hash).toMatch(/^scrypt\$/);
    // Only the hash of the session token is stored.
    const session = (await pool.query("SELECT token_hash FROM sessions WHERE user_id = $1", [res.body.user.id])).rows[0];
    expect(session.token_hash).toBe(hash_session_token(res.body.token));

    const me = await request(app).get("/auth/me").set("Authorization", `Bearer ${res.body.token}`);
    expect(me.status).toBe(200);
    expect(me.body).toEqual({ user: res.body.user });
  });

  it("rejects a taken nickname or email, ignoring case", async () => {
    const user = await create_test_user(app);

    const same_nick = await request(app)
      .post("/auth/register")
      .send({ nickname: user.nickname.toUpperCase(), email: "other@example.com", password: "password 1" });
    const same_email = await request(app)
      .post("/auth/register")
      .send({ nickname: `${user.nickname}x`, email: user.email.toUpperCase(), password: "password 1" });

    expect(same_nick.status).toBe(409);
    expect(same_nick.body.error).toMatchObject({ code: "already_exists", details: { parameter: "nickname" } });
    expect(same_email.status).toBe(409);
    expect(same_email.body.error).toMatchObject({ code: "already_exists", details: { parameter: "email" } });
  });

  it("logs in with the nickname or the email, case-insensitively", async () => {
    const user = await create_test_user(app);

    const by_nick = await request(app)
      .post("/auth/login")
      .send({ nickname: user.nickname.toUpperCase(), password: user.password });
    const by_email = await request(app)
      .post("/auth/login")
      .send({ nickname: user.email, password: user.password });

    expect(by_nick.status).toBe(200);
    expect(by_email.status).toBe(200);
    expect(by_nick.body.user.id).toBe(user.id);
    expect(by_nick.body.token).not.toBe(by_email.body.token);
  });

  it("gives the same answer for a wrong password and an unknown user", async () => {
    const user = await create_test_user(app);

    const wrong = await request(app).post("/auth/login").send({ nickname: user.nickname, password: "wrong password" });
    const unknown = await request(app).post("/auth/login").send({ nickname: "test_nobody_here", password: "whatever1" });

    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
    expect(wrong.body.error.code).toBe("invalid_credentials");
  });

  it("logout ends only that session", async () => {
    const user = await create_test_user(app);
    const second = await request(app).post("/auth/login").send({ nickname: user.nickname, password: user.password });

    expect((await request(app).post("/auth/logout").set(user.auth)).status).toBe(204);

    expect((await request(app).get("/auth/me").set(user.auth)).status).toBe(401);
    const other = await request(app).get("/auth/me").set("Authorization", `Bearer ${second.body.token}`);
    expect(other.status).toBe(200);
  });

  it("an expired session is rejected", async () => {
    const user = await create_test_user(app);
    await pool.query("UPDATE sessions SET expires_at = now() - interval '1 minute' WHERE user_id = $1", [user.id]);

    const res = await request(app).get("/auth/me").set(user.auth);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("unauthorized");
  });
});
