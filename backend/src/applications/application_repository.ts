import type { db_client } from "../db.ts";

export const application_statuses = [
  "saved",
  "applied",
  "interview",
  "offer",
  "rejected",
  "no_answer",
] as const;
export type application_status = (typeof application_statuses)[number];

export type application = {
  job_id: number;
  status: application_status;
  note: string | null;
  created_at: Date;
  updated_at: Date;
  job: {
    id: number;
    title: string;
    company_name: string | null;
    location: string | null;
    url: string;
    is_active: boolean;
  };
};

const application_select = `
  SELECT a.job_id, a.status, a.note, a.created_at, a.updated_at,
         json_build_object('id', j.id, 'title', j.title, 'company_name', j.company_name,
                           'location', j.location, 'url', j.url, 'is_active', j.is_active) AS job
  FROM applications a JOIN jobs j ON j.id = a.job_id`;

// Most recently changed first. Inactive jobs stay: the user may still be in
// an interview after the ad was taken down.
export async function list_applications(
  db: db_client,
  user_id: number,
  status?: application_status,
): Promise<application[]> {
  const result = await db.query<application>(
    `${application_select}
     WHERE a.user_id = $1 AND ($2::text IS NULL OR a.status = $2)
     ORDER BY a.updated_at DESC, a.id DESC`,
    [user_id, status ?? null],
  );
  return result.rows;
}

export async function find_application(
  db: db_client,
  user_id: number,
  job_id: string,
): Promise<application | null> {
  const result = await db.query<application>(
    `${application_select} WHERE a.user_id = $1 AND a.job_id = $2`,
    [user_id, job_id],
  );
  return result.rows[0] ?? null;
}

export type application_change = {
  status?: application_status;
  // undefined: keep the note; null: clear it.
  note?: string | null;
};

// Creates the row ('saved' unless a status is given) or changes the given
// fields. Returns whether it was created. Throws the foreign key violation
// (23503) when the job does not exist.
export async function upsert_application(
  db: db_client,
  user_id: number,
  job_id: string,
  change: application_change,
): Promise<boolean> {
  const result = await db.query<{ created: boolean }>(
    `INSERT INTO applications (user_id, job_id, status, note)
     VALUES ($1, $2, COALESCE($3, 'saved'), $4)
     ON CONFLICT (user_id, job_id) DO UPDATE
     SET status = COALESCE($3, applications.status),
         note = CASE WHEN $5 THEN EXCLUDED.note ELSE applications.note END
     RETURNING (xmax = 0) AS created`,
    [user_id, job_id, change.status ?? null, change.note ?? null, change.note !== undefined],
  );
  return result.rows[0]!.created;
}

export async function delete_application(
  db: db_client,
  user_id: number,
  job_id: string,
): Promise<boolean> {
  const result = await db.query("DELETE FROM applications WHERE user_id = $1 AND job_id = $2", [
    user_id,
    job_id,
  ]);
  return (result.rowCount ?? 0) > 0;
}
