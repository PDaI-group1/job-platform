import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { mock_jobs } from "../data/mock_jobs";
import {
  get_job_match,
  get_saved_job,
  save_job,
  unsave_job,
  wait_for_poll,
  type job_match_response,
  type skill_match,
} from "../services/cv_api";
import type { job } from "../types/job";

type JobDetailsPageProps = {
  token: string | null;
};

const use_mock_data = import.meta.env.VITE_USE_MOCK_DATA === "true";

function format_date(date: string | null) {
  if (!date) return "Not specified";

  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(date));
}

function format_salary(job: job) {
  if (job.salary_min === null && job.salary_max === null) {
    return "Not specified";
  }

  const range =
    job.salary_min === job.salary_max
      ? `${job.salary_min}`
      : `${job.salary_min ?? "?"} - ${job.salary_max ?? "?"}`;

  return `${range} ${job.salary_currency}${
    job.salary_period ? ` / ${job.salary_period}` : ""
  }`;
}

function SkillBreakdown({
  title,
  skills,
}: {
  title: string;
  skills: skill_match[];
}) {
  if (skills.length === 0) return null;

  return (
    <section className="match_skill_group">
      <h3>{title}</h3>
      <ul className="match_skill_list">
        {skills.map((item, index) => (
          <li key={`${item.skill.join("-")}-${index}`}>
            <span>
              {item.skill.join(" / ")}
              {item.matched_by ? ` — matched by ${item.matched_by}` : ""}
            </span>
            <strong className={`skill_status skill_status_${item.status}`}>
              {item.status}
            </strong>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function JobDetailsPage({ token }: JobDetailsPageProps) {
  const { id } = useParams();
  const [job, set_job] = useState<job | null>(null);
  const [loading, set_loading] = useState(true);
  const [error, set_error] = useState<string | null>(null);
  const [match, set_match] = useState<job_match_response | null>(null);
  const [match_error, set_match_error] = useState<string | null>(null);
  const [match_loading, set_match_loading] = useState(Boolean(token));
  const [is_saved, set_is_saved] = useState(false);
  const [save_loading, set_save_loading] = useState(false);
  const [save_error, set_save_error] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    async function load_personal_data() {
      if (!token) return;
      if (!id || !/^\d+$/.test(id)) {
        set_match_loading(false);
        return;
      }
      try {
        const auth_token = token;
        const job_id = Number(id);
        const saved_job = await get_saved_job(
          auth_token,
          job_id,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        set_is_saved(saved_job !== null);
        let match_result = await get_job_match(
          auth_token,
          job_id,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        set_match(match_result);
        while (
          match_result.status === "waiting_for_profile" ||
          match_result.status === "pending"
        ) {
          await wait_for_poll(controller.signal);
          match_result = await get_job_match(
            auth_token,
            job_id,
            controller.signal,
          );
          if (controller.signal.aborted) return;
          set_match(match_result);
        }
      } catch (request_error) {
        if (!controller.signal.aborted) {
          set_match_error(
            request_error instanceof Error
              ? request_error.message
              : "Unable to load your match details.",
          );
        }
      } finally {
        if (!controller.signal.aborted) set_match_loading(false);
      }
    }

    void load_personal_data();
    return () => controller.abort();
  }, [id, token]);

  async function toggle_saved() {
    if (!token || !job) return;
    set_save_loading(true);
    set_save_error(null);
    try {
      if (is_saved) {
        await unsave_job(token, job.id);
        set_is_saved(false);
      } else {
        await save_job(token, job.id);
        set_is_saved(true);
      }
    } catch (request_error) {
      set_save_error(
        request_error instanceof Error
          ? request_error.message
          : "Unable to update saved job.",
      );
    } finally {
      set_save_loading(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();

    async function load_job() {
      set_loading(true);
      set_error(null);
      set_job(null);

      if (use_mock_data) {
        set_job(mock_jobs.find((item) => item.id === Number(id)) ?? null);
        set_loading(false);
        return;
      }

      const api_base_url = import.meta.env.VITE_API_BASE_URL?.trim();
      if (!api_base_url) {
        set_error("Set VITE_API_BASE_URL to connect to the jobs API.");
        set_loading(false);
        return;
      }

      try {
        const job_url = new URL(
          `${api_base_url.replace(/\/+$/, "")}/jobs/${encodeURIComponent(id ?? "")}`,
        );
        const response = await fetch(job_url, { signal: controller.signal });
        if (response.status === 404) return;
        if (!response.ok) {
          throw new Error(`Unable to load job (HTTP ${response.status}).`);
        }

        set_job((await response.json()) as job);
      } catch (request_error) {
        if (!controller.signal.aborted) {
          set_error(
            request_error instanceof Error
              ? request_error.message
              : "Unable to load job.",
          );
        }
      } finally {
        if (!controller.signal.aborted) set_loading(false);
      }
    }

    void load_job();
    return () => controller.abort();
  }, [id]);

  if (loading) {
    return (
      <main className="details_container">
        <p className="empty_state" role="status">
          Loading job...
        </p>
      </main>
    );
  }

  if (error) {
    return (
      <main className="details_container">
        <Link to="/jobs" className="back_link">
          Back to jobs
        </Link>

        <p className="empty_state" role="alert">
          {error}
        </p>
      </main>
    );
  }

  if (!job) {
    return (
      <main className="details_container">
        <Link to="/jobs" className="back_link">
          Back to jobs
        </Link>

        <h2>Job not found</h2>
        <p>This job listing does not exist.</p>
      </main>
    );
  }

  return (
    <main className="details_container">
      <Link to="/jobs" className="back_link">
        Back to jobs
      </Link>

      <section className="details_header">
        <div>
          <span className="details_source">{job.source}</span>

          <h1>{job.title}</h1>

          <p className="details_company">
            {job.company_name ?? "Unknown company"}
          </p>
        </div>

        <span className={job.is_active ? "active_badge" : "inactive_badge"}>
          {job.is_active ? "Active" : "Inactive"}
        </span>
      </section>

      <a
        href={job.url}
        target="_blank"
        rel="noopener noreferrer"
        className="apply_button"
      >
        Apply on original website
      </a>
      {token ? (
        <button
          className="save_job_button details_save_button"
          type="button"
          disabled={save_loading}
          aria-pressed={is_saved}
          onClick={() => void toggle_saved()}
        >
          {save_loading ? "Saving..." : is_saved ? "Saved" : "Save job"}
        </button>
      ) : (
        <p className="save_job_hint">
          <Link to="/login">Log in</Link> to save this job and see your match.
        </p>
      )}
      {save_error && (
        <p className="auth_error" role="alert">
          {save_error}
        </p>
      )}

      <div className="details_grid">
        <section className="details_main">
          <div className="details_card">
            <h2>Job description</h2>

            <p className="description_text">
              {job.description ?? "No description available."}
            </p>
          </div>

          <div className="details_card">
            <h2>Required skills</h2>

            {job.skills.length > 0 ? (
              <div className="job_tags">
                {job.skills.map((skill) => (
                  <span className="skill_tag" key={skill}>
                    {skill}
                  </span>
                ))}
              </div>
            ) : (
              <p>Not specified</p>
            )}
          </div>
          {token && (
            <section className="details_card match_details_card">
              <h2>Your match</h2>
              {match_loading ? (
                <p role="status">Loading your match...</p>
              ) : match_error ? (
                <p className="auth_error" role="alert">
                  {match_error}
                </p>
              ) : match?.status === "no_cv" ? (
                <p>
                  Upload a CV to see how this job matches your skills.{" "}
                  <Link to="/cv">Upload CV</Link>
                </p>
              ) : match?.status === "waiting_for_profile" ||
                match?.status === "pending" ? (
                <p role="status">Your profile or match is still being prepared.</p>
              ) : match?.status === "profile_failed" ? (
                <p>Your latest CV could not be analysed. Upload another CV to try again.</p>
              ) : match?.match ? (
                <>
                  <div className="match_summary">
                    <strong>
                      {match.match.score === null
                        ? "No score available"
                        : `${match.match.score.toFixed(0)}% match`}
                    </strong>
                    {match.match.note && <span>{match.match.note}</span>}
                  </div>
                  <SkillBreakdown title="Must-have skills" skills={match.match.must_have} />
                  <SkillBreakdown title="Nice-to-have skills" skills={match.match.nice_to_have} />
                  {match.match.languages.length > 0 && (
                    <section className="match_skill_group">
                      <h3>Languages</h3>
                      <ul className="match_skill_list">
                        {match.match.languages.map((language) => (
                          <li key={`${language.code}-${language.requirement}`}>
                            <span>
                              {language.code} ({language.requirement})
                            </span>
                            <strong>{language.cv_level ?? "Not listed"}</strong>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                </>
              ) : (
                <p>No match details are available for this job yet.</p>
              )}
            </section>
          )}
        </section>

        <aside className="details_sidebar">
          <div className="details_card">
            <h2>Job information</h2>

            <div className="info_item">
              <span>Location</span>
              <strong>{job.location ?? "Not specified"}</strong>
            </div>

            <div className="info_item">
              <span>Employment type</span>
              <strong>
                {job.employment_type?.replaceAll("_", " ") ?? "Not specified"}
              </strong>
            </div>

            <div className="info_item">
              <span>Remote type</span>
              <strong>{job.remote_type ?? "Not specified"}</strong>
            </div>

            <div className="info_item">
              <span>Salary</span>
              <strong>{format_salary(job)}</strong>
            </div>

            <div className="info_item">
              <span>Language</span>
              <strong>{job.language ?? "Not specified"}</strong>
            </div>

            <div className="info_item">
              <span>Published</span>
              <strong>{format_date(job.published_at)}</strong>
            </div>

            <div className="info_item">
              <span>Application deadline</span>
              <strong>{format_date(job.deadline_at)}</strong>
            </div>
          </div>

          <div className="details_card">
            <h2>Source information</h2>

            <div className="info_item">
              <span>Source</span>
              <strong>{job.source}</strong>
            </div>

            <div className="info_item">
              <span>Source job ID</span>
              <strong>{job.source_job_id}</strong>
            </div>

            <div className="info_item">
              <span>Last scraped</span>
              <strong>{format_date(job.scraped_at)}</strong>
            </div>
          </div>
        </aside>
      </div>
    </main>
  );
}
