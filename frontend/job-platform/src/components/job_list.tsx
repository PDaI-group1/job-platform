import { useState } from "react";
import { Link } from "react-router-dom";
import {
  save_job,
  unsave_job,
  type match_list_item,
} from "../services/cv_api";
import { format_employment_type } from "../utils/format_job";
import type { job } from "../types/job";

type JobListProps = {
  jobs: job[];
  matches: match_list_item[];
  token: string | null;
  saved_job_ids: number[];
  on_saved_job: (job_id: number, is_saved: boolean) => void;
};

export default function JobList({
  jobs,
  matches,
  token,
  saved_job_ids,
  on_saved_job,
}: JobListProps) {
  const [saving_job_id, set_saving_job_id] = useState<number | null>(null);
  const [save_error, set_save_error] = useState<string | null>(null);

  async function toggle_saved(job_id: number) {
    if (!token) return;
    set_saving_job_id(job_id);
    set_save_error(null);
    try {
      if (saved_job_ids.includes(job_id)) {
        await unsave_job(token, job_id);
        on_saved_job(job_id, false);
      } else {
        await save_job(token, job_id);
        on_saved_job(job_id, true);
      }
    } catch (request_error) {
      set_save_error(
        request_error instanceof Error
          ? request_error.message
          : "Unable to update saved job.",
      );
    } finally {
      set_saving_job_id(null);
    }
  }

  if (jobs.length === 0) {
    return <div className="empty_state">No jobs found.</div>;
  }

  const matches_by_job_id = new Map(
    matches.map((item) => [item.job.id, item]),
  );

  return (
    <div>
      {save_error && (
        <p className="auth_error" role="alert">
          {save_error}
        </p>
      )}
      <div className="job_list">
        {jobs.map((job) => {
          const match = matches_by_job_id.get(job.id);
          const is_saved = saved_job_ids.includes(job.id);
          return (
            <article className="job_card" key={job.id}>
              <Link className="job_card_link" to={`/jobs/${job.id}`}>
                <div className="job_main">
                  <div className="job_heading">
                    <h3>{job.title}</h3>

                    <span className="job_status">
                      {job.is_active ? "Active" : "Inactive"}
                    </span>
                  </div>

                  <p className="job_company">
                    {job.company_name ?? "Unknown company"}
                  </p>

                  <div className="job_details">
                    <span>{job.location ?? "Location unknown"}</span>
                    <span>
                      {format_employment_type(job.employment_type) ??
                        "Not specified"}
                    </span>
                    <span>{job.remote_type ?? "Not specified"}</span>
                  </div>

                  <div className="job_tags">
                    {job.skills.map((skill) => (
                      <span className="skill_tag" key={skill}>
                        {skill}
                      </span>
                    ))}
                  </div>

                  {match && (
                    <div className="job_match_score">
                      <span>Your match</span>
                      <strong>
                        {match.score === null
                          ? match.note ?? "Not enough requirements"
                          : `${match.score.toFixed(0)}%`}
                      </strong>
                    </div>
                  )}
                </div>

                <div className="job_meta">
                  <strong>
                    {job.salary_min !== null || job.salary_max !== null
                      ? `${job.salary_min ?? "?"} - ${job.salary_max ?? "?"} ${job.salary_currency}`
                      : "Salary not specified"}
                  </strong>

                  <span>{job.source}</span>
                </div>
              </Link>
              {token && (
                <button
                  className="save_job_button"
                  type="button"
                  disabled={saving_job_id !== null}
                  aria-pressed={is_saved}
                  onClick={() => void toggle_saved(job.id)}
                >
                  {saving_job_id === job.id
                    ? "Saving..."
                    : is_saved
                      ? "Saved"
                      : "Save job"}
                </button>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
