// Password hashing and request validation; no database needed.
import request from "supertest";
import { describe, expect, it } from "vitest";
import { create_app } from "../src/app.ts";
import { hash_password, verify_password } from "../src/auth/passwords.ts";
import type { db_client } from "../src/db.ts";

describe("passwords", () => {
  it("stores a salted scrypt hash, never the password", async () => {
    const hash = await hash_password("correct horse battery");
    expect(hash).toMatch(/^scrypt\$16384\$8\$1\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
    expect(hash).not.toContain("correct horse");
    expect(await hash_password("correct horse battery")).not.toBe(hash);
  });

  it("verifies the right password and rejects others", async () => {
    const hash = await hash_password("Salasana-123 äö");
    expect(await verify_password("Salasana-123 äö", hash)).toBe(true);
    expect(await verify_password("salasana-123 äö", hash)).toBe(false);
    expect(await verify_password("", hash)).toBe(false);
    expect(await verify_password("x", "not-a-hash")).toBe(false);
  });
});

describe("register and login validation (before the database)", () => {
  const no_db = {
    query: () => {
      throw new Error("the database must not be called");
    },
  } as unknown as db_client;
  const app = create_app({ db: no_db, cors_origins: [] });
  const valid = { nickname: "maija_e", email: "maija@example.com", password: "long enough" };

  it.each([
    [{ ...valid, nickname: "ab" }, "nickname"],
    [{ ...valid, nickname: "has space" }, "nickname"],
    [{ ...valid, nickname: "a@b" }, "nickname"],
    [{ ...valid, email: "not-an-email" }, "email"],
    [{ ...valid, password: "short" }, "password"],
    [{ ...valid, password: "x".repeat(129) }, "password"],
    [{ email: valid.email, password: valid.password }, "nickname"],
    [{ ...valid, nickname: 42 }, "nickname"],
  ])("register %j -> 400 for %s", async (body, parameter) => {
    const res = await request(app).post("/auth/register").send(body);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: "invalid_parameter", details: { parameter } });
  });

  it("requires a JSON object", async () => {
    const text = await request(app).post("/auth/register").type("text").send("nickname=x");
    const broken = await request(app)
      .post("/auth/login")
      .set("Content-Type", "application/json")
      .send("{not json");
    expect(text.status).toBe(400);
    expect(broken.status).toBe(400);
    expect(broken.body.error.code).toBe("bad_request");
  });

  it("login needs a nickname and a password", async () => {
    const res = await request(app).post("/auth/login").send({ nickname: "maija_e" });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual({ parameter: "password" });
  });
});
