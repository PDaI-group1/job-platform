// Saved jobs and application tracking (#24, #25) against the test database.
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { create_app } from "../src/app.ts";
import { create_pool } from "../src/db.ts";
import { create_test_user, type test_user } from "./helpers/auth.ts";
import { test_database_url, use_test_database } from "./helpers/database.ts";

describe.skipIf(!test_database_url)("applications", () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof create_app>;
  let me: test_user;
  let job_ids: number[];

  const put = (job_id: number, body?: object, user = me) => {
    const req = request(app).put(`/applications/${job_id}`).set(user.auth);
    return body ? req.send(body) : req;
  };

  beforeAll(async () => {
    pool = create_pool(use_test_database());
    app = create_app({ db: pool, cors_origins: [] });
    job_ids = (await pool.query<{ id: number }>("SELECT id FROM jobs ORDER BY id LIMIT 3")).rows.map((r) =>
      Number(r.id),
    );
  });

  beforeEach(async () => {
    me = await create_test_user(app);
  });

  afterAll(async () => {
    await pool?.query("DELETE FROM users WHERE nickname LIKE 'test\\_%'");
    await pool?.end();
  });

  it("saves a job with an empty body (#24) and lists it", async () => {
    const saved = await put(job_ids[0]!);

    expect(saved.status).toBe(201);
    expect(saved.body).toMatchObject({
      job_id: job_ids[0],
      status: "saved",
      note: null,
      job: { id: job_ids[0], title: expect.any(String), url: expect.any(String), is_active: expect.any(Boolean) },
    });

    // Saving again changes nothing and is not an error.
    const again = await put(job_ids[0]!);
    expect(again.status).toBe(200);
    expect(again.body.status).toBe("saved");

    const list = await request(app).get("/applications?status=saved").set(me.auth);
    expect(list.body.data.map((a: { job_id: number }) => a.job_id)).toEqual([job_ids[0]]);
  });

  it("moves an application through the statuses with a note (#25)", async () => {
    await put(job_ids[0]!);

    const applied = await put(job_ids[0]!, { status: "applied", note: "  Lähetetty CV ja saatekirje ✓  " });
    expect(applied.status).toBe(200);
    expect(applied.body).toMatchObject({ status: "applied", note: "Lähetetty CV ja saatekirje ✓" });

    // Changing only the status keeps the note.
    const interview = await put(job_ids[0]!, { status: "interview" });
    expect(interview.body).toMatchObject({ status: "interview", note: "Lähetetty CV ja saatekirje ✓" });

    // null clears the note.
    const cleared = await put(job_ids[0]!, { note: null });
    expect(cleared.body).toMatchObject({ status: "interview", note: null });

    const single = await request(app).get(`/applications/${job_ids[0]}`).set(me.auth);
    expect(single.body.status).toBe("interview");
  });

  it("can create an application directly with a status", async () => {
    const res = await put(job_ids[1]!, { status: "no_answer" });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("no_answer");
  });

  it("filters by status and lists the most recently changed first", async () => {
    await put(job_ids[0]!);
    await put(job_ids[1]!, { status: "applied" });
    await put(job_ids[2]!);
    await put(job_ids[0]!, { status: "offer" });

    const all = await request(app).get("/applications").set(me.auth);
    expect(all.body.data.map((a: { job_id: number }) => a.job_id)).toEqual([job_ids[0], job_ids[2], job_ids[1]]);

    const saved = await request(app).get("/applications?status=saved").set(me.auth);
    expect(saved.body.data.map((a: { job_id: number }) => a.job_id)).toEqual([job_ids[2]]);
  });

  it("validates status, note and the job", async () => {
    const bad_status = await put(job_ids[0]!, { status: "hired" });
    const long_note = await put(job_ids[0]!, { note: "x".repeat(1001) });
    const bad_filter = await request(app).get("/applications?status=hired").set(me.auth);
    const no_job = await put(999999999);

    expect(bad_status.status).toBe(400);
    expect(bad_status.body.error.details).toEqual({ parameter: "status" });
    expect(long_note.status).toBe(400);
    expect(long_note.body.error.details).toEqual({ parameter: "note" });
    expect(bad_filter.status).toBe(400);
    expect(no_job.status).toBe(404);
  });

  it("unsaves a job and keeps applications private", async () => {
    await put(job_ids[0]!);
    const other = await create_test_user(app);

    expect((await request(app).get(`/applications/${job_ids[0]}`).set(other.auth)).status).toBe(404);
    expect((await request(app).delete(`/applications/${job_ids[0]}`).set(other.auth)).status).toBe(404);
    expect((await request(app).get("/applications").set(other.auth)).body.data).toEqual([]);
    expect((await request(app).get("/applications")).status).toBe(401);

    expect((await request(app).delete(`/applications/${job_ids[0]}`).set(me.auth)).status).toBe(204);
    expect((await request(app).get(`/applications/${job_ids[0]}`).set(me.auth)).status).toBe(404);
  });
});
