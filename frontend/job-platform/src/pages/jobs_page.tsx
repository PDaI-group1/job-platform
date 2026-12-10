import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import JobList from "../components/job_list";
import { mock_jobs } from "../data/mock_jobs";
import {
  get_cv_matches,
  list_cvs,
  list_saved_job_ids,
  wait_for_poll,
  type match_list_item,
  type match_status,
} from "../services/cv_api";
import type { job } from "../types/job";

type JobsPageProps = {
  token: string | null;
};

type jobs_response = {
  data: job[];
  pagination: {
    total: number;
  };
};

const use_mock_data = import.meta.env.VITE_USE_MOCK_DATA === "true";

function JobsPage({ token }: JobsPageProps) {
  const [search_query, set_search_query] = useState("");
  const [location_filter, set_location_filter] = useState("");
  const [employment_filter, set_employment_filter] = useState("all");
  const [remote_filter, set_remote_filter] = useState("all");
  const [sort_order, set_sort_order] = useState("newest");
  const [jobs, set_jobs] = useState<job[]>([]);
  const [total, set_total] = useState(0);
  const [loading, set_loading] = useState(true);
  const [error, set_error] = useState<string | null>(null);
  const [match_state, set_match_state] = useState<{
    token: string | null;
    matches: match_list_item[];
    status: match_status | "loading" | "signed_out";
    error: string | null;
  }>({
    token,
    matches: [],
    status: token ? "loading" : "signed_out",
    error: null,
  });
  const [saved_jobs_state, set_saved_jobs_state] = useState<{
    token: string | null;
    ids: number[];
    error: string | null;
  }>({ token, ids: [], error: null });

  useEffect(() => {
    const controller = new AbortController();

    async function load_matches() {
      if (!token) return;
      try {
        const cvs = await list_cvs(token, controller.signal);
        if (controller.signal.aborted) return;
        const current_cv = cvs[0];
        if (!current_cv) {
          set_match_state({
            token,
            matches: [],
            status: "no_cv",
            error: null,
          });
          return;
        }

        let result = await get_cv_matches(
          token,
          current_cv.id,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        set_match_state({
          token,
          matches: result.data,
          status: result.status,
          error: null,
        });
        while (
          result.status === "waiting_for_profile" ||
          result.status === "pending"
        ) {
          await wait_for_poll(controller.signal);
          result = await get_cv_matches(
            token,
            current_cv.id,
            controller.signal,
          );
          if (controller.signal.aborted) return;
          set_match_state({
            token,
            matches: result.data,
            status: result.status,
            error: null,
          });
        }
      } catch (request_error) {
        if (!controller.signal.aborted) {
          set_match_state({
            token,
            matches: [],
            status: "loading",
            error:
              request_error instanceof Error
                ? request_error.message
                : "Unable to load your job matches.",
          });
        }
      }
    }

    void load_matches();
    return () => controller.abort();
  }, [token]);

  useEffect(() => {
    const controller = new AbortController();
    if (!token) return () => controller.abort();
    const auth_token = token;

    async function load_saved_jobs() {
      try {
        const ids = await list_saved_job_ids(auth_token, controller.signal);
        if (!controller.signal.aborted) {
          set_saved_jobs_state({ token: auth_token, ids, error: null });
        }
      } catch (request_error) {
        if (!controller.signal.aborted) {
          set_saved_jobs_state({
            token: auth_token,
            ids: [],
            error:
              request_error instanceof Error
                ? request_error.message
                : "Unable to load saved jobs.",
          });
        }
      }
    }

    void load_saved_jobs();
    return () => controller.abort();
  }, [token]);

  useEffect(() => {
    const controller = new AbortController();

    async function load_jobs() {
      set_loading(true);
      set_error(null);

      if (use_mock_data) {
        const query = search_query.trim().toLowerCase();
        const location = location_filter.trim().toLowerCase();
        const filtered_jobs = mock_jobs.filter((job) => {
          const matches_query =
            !query ||
            [job.title, job.company_name, job.description]
              .filter((value): value is string => value !== null)
              .some((value) => value.toLowerCase().includes(query));
          const matches_location =
            !location || (job.location ?? "").toLowerCase().includes(location);
          const matches_employment =
            employment_filter === "all" ||
            job.employment_type === employment_filter;
          const matches_remote =
            remote_filter === "all" || job.remote_type === remote_filter;

          return (
            matches_query &&
            matches_location &&
            matches_employment &&
            matches_remote
          );
        });

        filtered_jobs.sort((a, b) => {
          if (sort_order === "company_name") {
            return (a.company_name ?? "").localeCompare(b.company_name ?? "");
          }

          const a_published_at = a.published_at
            ? Date.parse(a.published_at)
            : Number.NEGATIVE_INFINITY;
          const b_published_at = b.published_at
            ? Date.parse(b.published_at)
            : Number.NEGATIVE_INFINITY;
          return b_published_at - a_published_at;
        });

        set_jobs(filtered_jobs);
        set_total(filtered_jobs.length);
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
        const jobs_url = new URL(`${api_base_url.replace(/\/+$/, "")}/jobs`);
        const query = search_query.trim();
        if (query) jobs_url.searchParams.set("q", query);
        const location = location_filter.trim();
        if (location) jobs_url.searchParams.set("location", location);
        if (employment_filter !== "all") {
          jobs_url.searchParams.set("employment_type", employment_filter);
        }
        if (remote_filter !== "all") {
          jobs_url.searchParams.set("remote_type", remote_filter);
        }
        jobs_url.searchParams.set("sort", sort_order);

        const response = await fetch(jobs_url, { signal: controller.signal });
        if (!response.ok) {
          throw new Error(`Unable to load jobs (HTTP ${response.status}).`);
        }

        const result = (await response.json()) as jobs_response;
        set_jobs(result.data);
        set_total(result.pagination.total);
      } catch (request_error) {
        if (!controller.signal.aborted) {
          set_error(
            request_error instanceof Error
              ? request_error.message
              : "Unable to load jobs.",
          );
        }
      } finally {
        if (!controller.signal.aborted) set_loading(false);
      }
    }

    void load_jobs();
    return () => controller.abort();
  }, [employment_filter, location_filter, remote_filter, search_query, sort_order]);

  const current_match_state =
    match_state.token === token
      ? match_state
      : {
          token,
          matches: [],
          status: token ? ("loading" as const) : ("signed_out" as const),
          error: null,
        };
  const current_saved_jobs =
    saved_jobs_state.token === token
      ? saved_jobs_state
      : { token, ids: [], error: null };

  return (
    <main className="dashboard">
      <header className="page_header">
        <div>
          <h1>Job Board</h1>
          <p>Discover job opportunities in one place.</p>
        </div>

        <span className="total_count">
          {loading
            ? "Loading jobs..."
            : error
              ? "Jobs unavailable"
              : `${total} ${use_mock_data ? "mock " : ""}jobs found`}
        </span>
      </header>

      <section className="jobs_section">
        <div className="section_header">
          <div>
            <h2>Available positions</h2>
            <p>
              {loading
                ? "Loading results..."
                : error
                  ? "Unable to load results"
                  : `${total} results found`}
            </p>
          </div>
        </div>

        <div className="filters">
          <input
            type="text"
            placeholder="Search job titles or descriptions..."
            aria-label="Search job titles and descriptions"
            value={search_query}
            onChange={(event) => set_search_query(event.target.value)}
          />

          <input
            type="text"
            placeholder="Filter by location..."
            aria-label="Filter by location"
            value={location_filter}
            onChange={(event) => set_location_filter(event.target.value)}
          />

          <select
            aria-label="Filter by employment type"
            value={employment_filter}
            onChange={(event) => set_employment_filter(event.target.value)}
          >
            <option value="all">All employment types</option>
            <option value="full_time">Full time</option>
            <option value="part_time">Part time</option>
            <option value="internship">Internship</option>
            <option value="temporary">Temporary</option>
            <option value="contract">Contract</option>
          </select>

          <select
            aria-label="Filter by remote type"
            value={remote_filter}
            onChange={(event) => set_remote_filter(event.target.value)}
          >
            <option value="all">All work arrangements</option>
            <option value="remote">Remote</option>
            <option value="hybrid">Hybrid</option>
            <option value="onsite">On-site</option>
          </select>

          <select
            aria-label="Sort jobs"
            value={sort_order}
            onChange={(event) => set_sort_order(event.target.value)}
          >
            <option value="newest">Newest first</option>
            <option value="company_name">Company name (A–Z)</option>
          </select>
        </div>

        {loading ? (
          <p className="empty_state" role="status">
            Loading jobs...
          </p>
        ) : error ? (
          <p className="empty_state" role="alert">
            {error}
          </p>
        ) : (
          <>
            {token && (
              <div className="match_notice" role="status">
                {current_match_state.error ? (
                  <span role="alert">{current_match_state.error}</span>
                ) : current_match_state.status === "no_cv" ? (
                  <span>
                    Upload a CV to see your match scores.{" "}
                    <Link to="/cv">Upload CV</Link>
                  </span>
                ) : current_match_state.status === "profile_failed" ? (
                  <span>
                    Your latest CV could not be analysed. Upload another CV to
                    get match scores.
                  </span>
                ) : current_match_state.status === "loading" ||
                  current_match_state.status === "waiting_for_profile" ||
                  current_match_state.status === "pending" ? (
                  <span>Preparing your personalised match scores...</span>
                ) : (
                  <span>Showing match scores based on your latest CV.</span>
                )}
              </div>
            )}
            {current_saved_jobs.error && (
              <p className="auth_error" role="alert">
                {current_saved_jobs.error}
              </p>
            )}
            <JobList
              jobs={jobs}
              matches={current_match_state.matches}
              token={token}
              saved_job_ids={current_saved_jobs.ids}
              on_saved_job={(job_id, is_saved) => {
                set_saved_jobs_state((current) => {
                  const ids =
                    current.token === token ? current.ids : [];
                  return {
                    token,
                    ids: is_saved
                      ? ids.includes(job_id)
                        ? ids
                        : [...ids, job_id]
                      : ids.filter((id) => id !== job_id),
                    error: null,
                  };
                });
              }}
            />
          </>
        )}
      </section>
    </main>
  );
}

export default JobsPage;
