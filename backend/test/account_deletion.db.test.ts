// Deleting an account removes all of its data (#26).
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { create_app } from "../src/app.ts";
import { create_pool } from "../src/db.ts";
import { create_test_user } from "./helpers/auth.ts";
import { test_database_url, use_test_database } from "./helpers/database.ts";
import { fictional_cv_lines, make_pdf } from "./helpers/pdf.ts";
import { sample_match_results, sample_profile } from "./helpers/profiles.ts";
import { claim_cv, save_matches, save_profile } from "./helpers/worker.ts";

describe.skipIf(!test_database_url)("account deletion", () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof create_app>;

  const count = async (sql: string, id: number) =>
    Number((await pool.query(`SELECT count(*) AS n FROM ${sql}`, [id])).rows[0].n);

  beforeAll(async () => {
    pool = create_pool(use_test_database());
    app = create_app({ db: pool, cors_origins: [] });
  });

  afterAll(async () => {
    await pool?.query("DELETE FROM users WHERE nickname LIKE 'test\\_%'");
    await pool?.end();
  });

  it("needs the password again", async () => {
    const user = await create_test_user(app);

    const missing = await request(app).delete("/auth/me").set(user.auth).send({});
    const wrong = await request(app).delete("/auth/me").set(user.auth).send({ password: "not mine 123" });
    const anonymous = await request(app).delete("/auth/me").send({ password: user.password });

    expect(missing.status).toBe(400);
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe("invalid_credentials");
    expect(anonymous.status).toBe(401);
    expect(await count("users WHERE id = $1", user.id)).toBe(1);
  });

  it("removes the user, sessions, CVs with profiles and matches, and applications", async () => {
    await pool.query("DELETE FROM cvs");
    const user = await create_test_user(app);
    const bystander = await create_test_user(app);
    const job_id = Number((await pool.query("SELECT id FROM jobs ORDER BY id LIMIT 1")).rows[0].id);

    // Give the user one of everything.
    const cv = (
      await request(app)
        .post("/cvs")
        .set(user.auth)
        .attach("file", await make_pdf([fictional_cv_lines.join("\n")]), {
          filename: "cv.pdf",
          contentType: "application/pdf",
        })
    ).body as { id: number };
    const claim = (await claim_cv(pool))!;
    await save_profile(pool, claim, sample_profile, "test-model");
    await save_matches(pool, cv.id, [{ job_id, result: { ...sample_match_results[0], score: 50 } }], "m");
    await request(app).put(`/applications/${job_id}`).set(user.auth).send({ status: "applied", note: "x" });
    await request(app).put(`/applications/${job_id}`).set(bystander.auth);

    const res = await request(app).delete("/auth/me").set(user.auth).send({ password: user.password });
    expect(res.status).toBe(204);

    expect(await count("users WHERE id = $1", user.id)).toBe(0);
    expect(await count("sessions WHERE user_id = $1", user.id)).toBe(0);
    expect(await count("cvs WHERE user_id = $1", user.id)).toBe(0);
    expect(await count("cv_job_matches WHERE cv_id = $1", cv.id)).toBe(0);
    expect(await count("applications WHERE user_id = $1", user.id)).toBe(0);

    // The old token and the login no longer work.
    expect((await request(app).get("/auth/me").set(user.auth)).status).toBe(401);
    const login = await request(app).post("/auth/login").send({ nickname: user.nickname, password: user.password });
    expect(login.status).toBe(401);

    // Other users' data is untouched.
    expect(await count("applications WHERE user_id = $1", bystander.id)).toBe(1);
    expect((await request(app).get("/auth/me").set(bystander.auth)).status).toBe(200);
  });
});
