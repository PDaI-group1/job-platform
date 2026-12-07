// CV endpoints without a database: validation, errors, access checks, CORS.
import { randomBytes } from "node:crypto";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { create_app } from "../src/app.ts";
import { create_pool, type db_client } from "../src/db.ts";
import { max_pdf_bytes } from "../src/routes/cv_routes.ts";
import {
  fictional_cv_lines,
  make_long_pdf,
  make_pdf,
  make_pdf_without_text,
} from "./helpers/pdf.ts";

const frontend_origin = "http://localhost:5173";
const auth = { Authorization: `Bearer ${randomBytes(32).toString("base64url")}` };

// Answers only the session lookup (as a logged-in user) and fails on any other
// query: every rejected upload must be rejected before anything is written.
function session_only_db(on_other_query?: () => unknown): db_client {
  return {
    query: async (sql: string) => {
      if (sql.includes("FROM sessions")) {
        return { rows: [{ id: 1, nickname: "test_user", email: "t@example.com", created_at: new Date() }] };
      }
      if (on_other_query) return on_other_query();
      throw new Error("the database must not be called");
    },
  } as unknown as db_client;
}

const app = create_app({ db: session_only_db(), cors_origins: [frontend_origin] });
const pdf_type = { filename: "cv.pdf", contentType: "application/pdf" };
const upload = () => request(app).post("/cvs").set(auth);

let console_error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  console_error = vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("CV endpoints need a logged-in user", () => {
  const no_session_db = {
    query: async () => ({ rows: [] }),
  } as unknown as db_client;
  const anon_app = create_app({ db: no_session_db, cors_origins: [] });

  it.each([
    ["post", "/cvs"],
    ["get", "/cvs"],
    ["get", "/cvs/1"],
    ["delete", "/cvs/1"],
  ] as const)("%s %s without a session -> 401", async (method, url) => {
    const res = await request(anon_app)[method](url);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("unauthorized");
  });

  it("rejects a malformed Authorization header with 401", async () => {
    const res = await request(anon_app).get("/cvs/1").set("Authorization", "Bearer short");
    expect(res.status).toBe(401);
  });

  it("rejects an unknown or expired session with 401", async () => {
    const res = await request(anon_app).get("/cvs/1").set(auth);
    expect(res.status).toBe(401);
  });
});

describe("POST /cvs validation", () => {
  it("requires a file", async () => {
    const res = await upload();
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: "invalid_parameter", details: { parameter: "file" } });
  });

  it("requires the field name \"file\"", async () => {
    const res = await upload().attach("cv", await make_pdf(["x"]), pdf_type);
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual({ parameter: "file" });
  });

  it("accepts only one file and no other fields", async () => {
    const pdf = await make_pdf(["x"]);
    const two = await upload().attach("file", pdf, pdf_type).attach("file", pdf, pdf_type);
    const field = await upload().field("name", "x").attach("file", pdf, pdf_type);
    expect(two.status).toBe(400);
    expect(field.status).toBe(400);
  });

  it("rejects files over 4 MB with 413", async () => {
    const big = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(max_pdf_bytes)]);
    const res = await upload().attach("file", big, pdf_type);
    expect(res.status).toBe(413);
    expect(res.body.error).toMatchObject({ code: "file_too_large", details: { max_bytes: max_pdf_bytes } });
  });

  it("rejects a non-PDF even if it is called .pdf", async () => {
    const res = await upload().attach("file", Buffer.from("\u0089PNG\r\n\u001a\nimage"), pdf_type);
    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe("unsupported_file_type");
  });

  it("rejects a broken PDF", async () => {
    const res = await upload().attach("file", Buffer.from("%PDF-1.7\nbroken"), pdf_type);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("invalid_pdf");
  });

  it("rejects a PDF without text before writing anything", async () => {
    const res = await upload().attach("file", await make_pdf_without_text(), pdf_type);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("cv_no_text");
  });

  it("rejects too long text and does not echo it", async () => {
    const res = await upload().attach("file", await make_long_pdf(32_000), pdf_type);
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({ code: "cv_text_too_long", details: { max_length: 30_000 } });
    expect(JSON.stringify(res.body)).not.toContain("Lorem ipsum");
  });

  it("validates the id", async () => {
    const res = await request(app).get("/cvs/abc").set(auth);
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual({ parameter: "id" });
  });
});

describe("CV text never reaches logs or error responses", () => {
  it("logs a database error without its detail (which can contain the row)", async () => {
    const cv_line = fictional_cv_lines[1]!;
    const failing_app = create_app({
      db: session_only_db(() => {
        throw Object.assign(new Error('new row for relation "cvs" violates check constraint'), {
          severity: "ERROR",
          code: "23514",
          constraint: "cvs_text_length_chk",
          detail: `Failing row contains (1, 1, ${cv_line}).`,
        });
      }),
      cors_origins: [],
    });

    const res = await request(failing_app)
      .post("/cvs")
      .set(auth)
      .attach("file", await make_pdf([fictional_cv_lines.join("\n")]), pdf_type);

    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain(cv_line);
    const logged = JSON.stringify(console_error.mock.calls);
    expect(logged).toContain("cvs_text_length_chk");
    expect(logged).not.toContain(cv_line);
  });
});

describe("CORS", () => {
  it("allows the frontend to send Authorization with POST, PUT and DELETE", async () => {
    const res = await request(app)
      .options("/cvs/1")
      .set("Origin", frontend_origin)
      .set("Access-Control-Request-Method", "DELETE")
      .set("Access-Control-Request-Headers", "authorization");

    expect(res.status).toBe(204);
    expect(res.headers["access-control-allow-origin"]).toBe(frontend_origin);
    expect(res.headers["access-control-allow-methods"]).toContain("PUT");
    expect(res.headers["access-control-allow-headers"]).toContain("Authorization");
  });
});

describe("when the database is unreachable", () => {
  const pool = create_pool("postgresql://user:password@127.0.0.1:1/none");
  const down_app = create_app({ db: pool, cors_origins: [] });
  afterAll(() => pool.end());

  it("GET /cvs/:id -> 503 (the session lookup already fails)", async () => {
    const res = await request(down_app).get("/cvs/1").set(auth);
    expect(res.status).toBe(503);
  });
});
