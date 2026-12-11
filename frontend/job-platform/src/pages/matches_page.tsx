import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  get_cv_matches,
  list_cvs,
  wait_for_poll,
  type match_list_item,
} from "../services/cv_api";

type MatchesPageProps = { token: string | null };

type matches_data = {
  status: "waiting_for_profile" | "profile_failed" | "pending" | "ready";
  data: match_list_item[];
  pagination: {
    page: number;
    page_size: number;
    total: number;
    total_pages: number;
  };
};

function ScoreBadge({ score }: { score: number }) {
  let cls = "score_badge ";
  if (score >= 70) cls += "score_good";
  else if (score >= 40) cls += "score_partial";
  else cls += "score_poor";
  return <span className={cls}>{Math.round(score)}</span>;
}

export default function MatchesPage({ token }: MatchesPageProps) {
  const [cv_id, set_cv_id] = useState<number | null | undefined>(undefined);
  const [matches, set_matches] = useState<matches_data | null>(null);
  const [page, set_page] = useState(1);
  const [error, set_error] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    const auth_token = token;

    async function load_cv() {
      try {
        const cvs = await list_cvs(auth_token, controller.signal);
        if (!controller.signal.aborted) {
          set_cv_id(cvs[0]?.id ?? null);
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          set_error(err instanceof Error ? err.message : "Unable to load CV.");
          set_cv_id(null);
        }
      }
    }
    void load_cv();
    return () => controller.abort();
  }, [token]);

  useEffect(() => {
    if (!token || cv_id == null) return;
    const id = cv_id;
    const auth_token = token;
    const controller = new AbortController();

    async function load_matches() {
      try {
        let result = await get_cv_matches(
          auth_token,
          id,
          controller.signal,
          page,
          20,
        );
        if (controller.signal.aborted) return;
        set_matches(result as matches_data);
        while (
          result.status === "waiting_for_profile" ||
          result.status === "pending"
        ) {
          await wait_for_poll(controller.signal);
          result = await get_cv_matches(
            auth_token,
            id,
            controller.signal,
            page,
            20,
          );
          if (controller.signal.aborted) return;
          set_matches(result as matches_data);
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          set_error(
            err instanceof Error ? err.message : "Unable to load matches.",
          );
        }
      }
    }
    void load_matches();
    return () => controller.abort();
  }, [cv_id, token, page]);

  if (!token) {
    return (
      <main className="details_container">
        <section className="details_card cv_intro">
          <h1>Your job matches</h1>
          <p>Log in or create an account to see jobs matched to your CV.</p>
          <div className="cv_auth_links">
            <Link className="nav_button nav_button_primary" to="/login">
              Log in
            </Link>
            <Link className="nav_button nav_button_secondary" to="/register">
              Create account
            </Link>
          </div>
        </section>
      </main>
    );
  }

  if (cv_id === undefined) {
    return (
      <main className="dashboard">
        <p className="empty_state" role="status">
          Loading…
        </p>
      </main>
    );
  }

  if (error) {
    return (
      <main className="dashboard">
        <p className="empty_state" role="alert">
          {error}
        </p>
      </main>
    );
  }

  if (cv_id === null) {
    return (
      <main className="dashboard">
        <div className="page_header">
          <h1>My matches</h1>
        </div>
        <p className="empty_state">
          No CV uploaded yet.{" "}
          <Link to="/cv" className="nav_back_link">
            Upload your CV
          </Link>{" "}
          to see job matches.
        </p>
      </main>
    );
  }

  if (!matches) {
    return (
      <main className="dashboard">
        <div className="page_header">
          <h1>My matches</h1>
        </div>
        <p className="empty_state" role="status">
          Loading matches…
        </p>
      </main>
    );
  }

  if (matches.status === "waiting_for_profile") {
    return (
      <main className="dashboard">
        <div className="page_header">
          <h1>My matches</h1>
        </div>
        <p role="status">Your CV is being analysed…</p>
      </main>
    );
  }

  if (matches.status === "profile_failed") {
    return (
      <main className="dashboard">
        <div className="page_header">
          <h1>My matches</h1>
        </div>
        <p className="auth_error" role="alert">
          Could not analyse your CV.{" "}
          <Link to="/cv" className="nav_back_link">
            Upload a new CV
          </Link>{" "}
          to try again.
        </p>
      </main>
    );
  }

  if (matches.status === "pending") {
    return (
      <main className="dashboard">
        <div className="page_header">
          <h1>My matches</h1>
        </div>
        <p role="status">Finding matches…</p>
      </main>
    );
  }

  const { data, pagination } = matches;
  const scored = data.filter((e) => e.score !== null);
  const unscored = data.filter((e) => e.score === null);

  return (
    <main className="dashboard">
      <div className="page_header">
        <h1>My matches</h1>
        <span className="total_count">{pagination.total} jobs</span>
      </div>

      {data.length === 0 ? (
        <p className="empty_state">No matches yet.</p>
      ) : (
        <div className="match_list">
          {scored.map((entry) => (
            <Link
              key={entry.job.id}
              to={`/jobs/${entry.job.id}`}
              className="match_row"
            >
              <div className="match_info">
                <span className="match_title">{entry.job.title}</span>
                <span className="match_meta">
                  {[
                    entry.job.company_name,
                    entry.job.location,
                    entry.job.remote_type,
                    entry.job.employment_type,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
              <ScoreBadge score={entry.score!} />
            </Link>
          ))}

          {unscored.map((entry) => (
            <Link
              key={entry.job.id}
              to={`/jobs/${entry.job.id}`}
              className="match_row match_row_null"
            >
              <div className="match_info">
                <span className="match_title">{entry.job.title}</span>
                <span className="match_meta">
                  {[
                    entry.job.company_name,
                    entry.job.location,
                    entry.job.remote_type,
                    entry.job.employment_type,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <span className="match_note">
                  {entry.note ?? "Not enough requirements to score this job."}
                </span>
              </div>
              <span className="score_badge score_none">—</span>
            </Link>
          ))}
        </div>
      )}

      {pagination.total_pages > 1 && (
        <div className="pagination_controls">
          <button
            className="pagination_button"
            type="button"
            disabled={page <= 1}
            onClick={() => set_page((p) => p - 1)}
          >
            Previous
          </button>
          <span>
            {page} / {pagination.total_pages}
          </span>
          <button
            className="pagination_button"
            type="button"
            disabled={page >= pagination.total_pages}
            onClick={() => set_page((p) => p + 1)}
          >
            Next
          </button>
        </div>
      )}
    </main>
  );
}
