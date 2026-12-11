import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  delete_cv,
  get_cv,
  list_cvs,
  upload_cv,
  wait_for_poll,
  type cv_profile,
  type cv_record,
} from "../services/cv_api";

type CvPageProps = {
  token: string | null;
};

function Profile({ profile }: { profile: cv_profile }) {
  return (
    <div className="profile_sections">
      <section>
        <h3>Skills</h3>
        {profile.skills.length ? (
          <div className="job_tags">
            {profile.skills.map((skill) => (
              <span className="skill_tag" key={skill}>
                {skill}
              </span>
            ))}
          </div>
        ) : (
          <p>None identified.</p>
        )}
      </section>

      <section>
        <h3>Experience</h3>
        {profile.experience.length ? (
          <ul>
            {profile.experience.map((item, index) => (
              <li key={`${item.title}-${index}`}>
                {item.title}
                {item.years !== null ? ` - ${item.years} years` : ""}
              </li>
            ))}
          </ul>
        ) : (
          <p>None identified.</p>
        )}
      </section>

      <section>
        <h3>Education</h3>
        {profile.education.length ? (
          <ul>
            {profile.education.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : (
          <p>None identified.</p>
        )}
      </section>

      <section>
        <h3>Languages</h3>
        {profile.languages.length ? (
          <ul>
            {profile.languages.map((item) => (
              <li key={item.code}>
                {item.code}
                {item.level ? ` - ${item.level}` : ""}
              </li>
            ))}
          </ul>
        ) : (
          <p>None identified.</p>
        )}
      </section>
    </div>
  );
}

export default function CvPage({ token }: CvPageProps) {
  const [cv, set_cv] = useState<cv_record | null>(null);
  const [file, set_file] = useState<File | null>(null);
  const [consent, set_consent] = useState(false);
  const [loading_cv, set_loading_cv] = useState(Boolean(token));
  const [submitting, set_submitting] = useState(false);
  const [error, set_error] = useState<string | null>(null);
  const [confirm_delete, set_confirm_delete] = useState(false);
  const [deleting, set_deleting] = useState(false);
  const [delete_error, set_delete_error] = useState<string | null>(null);
  const load_controller = useRef<AbortController | null>(null);
  const request_controller = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    load_controller.current = controller;
    if (!token) {
      return () => controller.abort();
    }
    const auth_token = token;

    async function load_current_cv() {
      try {
        const cvs = await list_cvs(auth_token, controller.signal);
        if (controller.signal.aborted) return;
        if (cvs[0]) {
          let latest_cv = await get_cv(
            auth_token,
            cvs[0].id,
            controller.signal,
          );
          if (controller.signal.aborted) return;
          set_cv(latest_cv);
          if (!controller.signal.aborted) set_loading_cv(false);
          while (
            latest_cv.status === "pending" ||
            latest_cv.status === "processing"
          ) {
            await wait_for_poll(controller.signal);
            latest_cv = await get_cv(auth_token, cvs[0].id, controller.signal);
            if (controller.signal.aborted) return;
            set_cv(latest_cv);
          }
        }
      } catch (request_error) {
        if (!controller.signal.aborted) {
          if ((request_error as { status?: number }).status === 404) {
            set_cv(null);
          } else {
            set_error(
              request_error instanceof Error
                ? request_error.message
                : "Unable to load your CV.",
            );
          }
        }
      } finally {
        if (!controller.signal.aborted) set_loading_cv(false);
      }
    }

    void load_current_cv();
    return () => {
      controller.abort();
      if (load_controller.current === controller) {
        load_controller.current = null;
      }
    };
  }, [token]);

  async function handle_upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !file) return;

    request_controller.current?.abort();
    const controller = new AbortController();
    request_controller.current = controller;
    set_submitting(true);
    set_loading_cv(false);
    set_error(null);

    try {
      const created = await upload_cv(token, file, controller.signal);
      let updated = await get_cv(token, created.id, controller.signal);
      set_cv(updated);

      while (updated.status === "pending" || updated.status === "processing") {
        await wait_for_poll(controller.signal);
        updated = await get_cv(token, created.id, controller.signal);
        if (!controller.signal.aborted) set_cv(updated);
      }

      if (updated.status === "failed") {
        set_error(updated.error ?? "We could not analyse this CV.");
      }
    } catch (request_error) {
      if (
        !controller.signal.aborted &&
        !(
          request_error instanceof DOMException &&
          request_error.name === "AbortError"
        )
      ) {
        set_error(
          request_error instanceof Error
            ? request_error.message
            : "Unable to upload your CV.",
        );
      }
    } finally {
      if (!controller.signal.aborted) set_submitting(false);
      if (request_controller.current === controller) {
        request_controller.current = null;
      }
    }
  }

  async function handle_delete() {
    if (!token || !cv) return;
    load_controller.current?.abort();
    request_controller.current?.abort();
    set_deleting(true);
    set_delete_error(null);
    try {
      await delete_cv(token, cv.id);
      set_cv(null);
      set_confirm_delete(false);
      set_file(null);
      set_error(null);
      set_submitting(false);
      set_loading_cv(false);
    } catch (delete_request_error) {
      if (
        !(
          delete_request_error instanceof DOMException &&
          delete_request_error.name === "AbortError"
        )
      ) {
        set_delete_error(
          delete_request_error instanceof Error
            ? delete_request_error.message
            : "Could not delete CV.",
        );
      }
    } finally {
      set_deleting(false);
    }
  }

  if (!token) {
    return (
      <main className="details_container">
        <section className="details_card cv_intro">
          <h1>Build your skills profile</h1>
          <p>Log in or create an account to upload a CV and see job matches.</p>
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

  return (
    <main className="details_container">
      <header className="page_header cv_page_header">
        <div>
          <h1>Your skills profile</h1>
          <p>
            Upload a PDF CV to build your profile and find better job matches.
          </p>
        </div>
      </header>

      <section className="details_card cv_upload_card">
        <h2>Upload a CV</h2>
        <p className="cv_privacy_notice">
          Your PDF is used to extract text and is not retained. The extracted CV
          text and profile are stored until you delete your CV or account. To
          create your profile, email addresses and phone numbers are redacted,
          then the text (including your name) is sent to Google Gemini. Please
          read our{" "}
          <a
            href="https://github.com/PDaI-group1/job-platform/blob/main/docs/privacy.md"
            target="_blank"
            rel="noopener noreferrer"
          >
            privacy notice
          </a>{" "}
          and upload only if you agree.
        </p>

        <form className="cv_upload_form" onSubmit={handle_upload}>
          <label htmlFor="cv_file">PDF CV (up to 4 MB)</label>
          <input
            id="cv_file"
            type="file"
            accept="application/pdf,.pdf"
            onChange={(event) => {
              const selected_file = event.target.files?.[0] ?? null;
              if (selected_file && selected_file.size > 4 * 1024 * 1024) {
                set_file(null);
                set_error("The PDF may be at most 4 MB.");
                event.currentTarget.value = "";
                return;
              }
              set_error(null);
              set_file(selected_file);
            }}
            required
          />
          <label className="cv_consent">
            <input
              type="checkbox"
              checked={consent}
              onChange={(event) => set_consent(event.target.checked)}
              required
            />
            I have read the privacy notice and agree to this processing.
          </label>
          {error && (
            <p className="auth_error" role="alert">
              {error}
            </p>
          )}
          <button
            className="auth_submit cv_upload_submit"
            type="submit"
            disabled={!file || !consent || submitting}
          >
            {submitting ? "Processing CV..." : "Upload and build profile"}
          </button>
        </form>
      </section>

      <section className="details_card cv_profile_card" aria-live="polite">
        <h2>Profile</h2>
        {loading_cv ? (
          <p role="status">Loading your latest CV...</p>
        ) : cv ? (
          <>
            {cv.status === "done" && cv.profile ? (
              <>
                <p className="cv_status_text">Profile ready</p>
                <Profile profile={cv.profile} />
                <Link className="nav_back_link" to="/matches">
                  See my matching jobs →
                </Link>
              </>
            ) : cv.status === "failed" ? (
              <p className="auth_error">
                {cv.error ?? "We could not analyse this CV."}
              </p>
            ) : (
              <p role="status">
                Your CV is being analysed. This page will update when it is
                ready.
              </p>
            )}
            <div className="cv_delete_zone">
              {delete_error && (
                <p className="auth_error" role="alert">
                  {delete_error}
                </p>
              )}
              {confirm_delete ? (
                <>
                  <p>
                    Are you sure? This deletes your CV, profile and matches.
                  </p>
                  <div className="delete_confirm">
                    <button
                      className="danger_button"
                      type="button"
                      disabled={deleting}
                      onClick={handle_delete}
                    >
                      {deleting ? "Deleting…" : "Yes, delete"}
                    </button>
                    <button
                      className="nav_button nav_button_secondary"
                      type="button"
                      onClick={() => {
                        set_confirm_delete(false);
                        set_delete_error(null);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </>
              ) : (
                <button
                  className="danger_button"
                  type="button"
                  onClick={() => set_confirm_delete(true)}
                >
                  Delete CV
                </button>
              )}
            </div>
          </>
        ) : (
          <p>Your profile will appear here after you upload a CV.</p>
        )}
      </section>
    </main>
  );
}
