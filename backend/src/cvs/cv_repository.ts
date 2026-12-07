import type { db_client } from "../db.ts";

export const cv_statuses = ["pending", "processing", "done", "failed"] as const;
export type cv_status = (typeof cv_statuses)[number];

export type created_cv = {
  id: number;
  text_length: number;
  created_at: Date;
};

export type cv_row = {
  id: number;
  profile_status: cv_status;
  profile: unknown;
  text_length: number;
  created_at: Date;
  updated_at: Date;
};

const cv_columns = `id, profile_status, profile, char_length(text)::int AS text_length,
                    created_at, updated_at`;

// The API only creates CVs, reads their status and deletes them.
// Everything about processing (profile, model, error, attempts) is written by
// the worker, see docs/cv-processing.md.
export async function insert_cv(
  db: db_client,
  user_id: number,
  text: string,
): Promise<created_cv> {
  const result = await db.query<created_cv>(
    `INSERT INTO cvs (user_id, text)
     VALUES ($1, $2)
     RETURNING id, char_length(text)::int AS text_length, created_at`,
    [user_id, text],
  );
  return result.rows[0]!;
}

// Newest first.
export async function list_cvs(db: db_client, user_id: number): Promise<cv_row[]> {
  const result = await db.query<cv_row>(
    `SELECT ${cv_columns} FROM cvs WHERE user_id = $1 ORDER BY created_at DESC, id DESC`,
    [user_id],
  );
  return result.rows;
}

// Only the owner gets the row; for anyone else the CV does not exist.
// profile_model and profile_error stay internal.
export async function find_cv(
  db: db_client,
  id: string,
  user_id: number,
): Promise<cv_row | null> {
  const result = await db.query<cv_row>(
    `SELECT ${cv_columns} FROM cvs WHERE id = $1 AND user_id = $2`,
    [id, user_id],
  );
  return result.rows[0] ?? null;
}

// Deletes the row completely, also while the worker is processing it: the worker
// then finds nothing to update and drops its result.
export async function delete_cv(db: db_client, id: string, user_id: number): Promise<boolean> {
  const result = await db.query("DELETE FROM cvs WHERE id = $1 AND user_id = $2", [id, user_id]);
  return (result.rowCount ?? 0) > 0;
}
