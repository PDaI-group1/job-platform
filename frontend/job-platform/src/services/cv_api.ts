export type cv_profile = {
  skills: string[];
  experience: { title: string; years: number | null }[];
  education: string[];
  languages: { code: string; level: string | null }[];
  skill_matches: { raw: string; label: string | null; score: number }[];
};

export type cv_record = {
  id: number;
  status: "pending" | "processing" | "done" | "failed";
  profile: cv_profile | null;
  error: string | null;
  text_length: number;
  created_at: string;
  updated_at: string;
};

export type match_status =
  | "no_cv"
  | "waiting_for_profile"
  | "profile_failed"
  | "pending"
  | "ready";

export type match_list_item = {
  job: {
    id: number;
    title: string;
    company_name: string | null;
    location: string | null;
    remote_type: string | null;
    employment_type: string | null;
    url: string;
    published_at: string | null;
  };
  score: number | null;
  note: string | null;
  computed_at: string;
};

export type skill_match = {
  skill: string[];
  status: "matched" | "partial" | "missing";
  matched_by: string | null;
  score: number;
};

export type job_match = {
  score: number | null;
  note: string | null;
  must_have: skill_match[];
  nice_to_have: skill_match[];
  languages: {
    code: string;
    requirement: "required" | "advantage";
    cv_level: string | null;
  }[];
  computed_at: string;
};

export type job_match_response = {
  status: match_status;
  cv_id: number | null;
  match: job_match | null;
};

function get_api_base_url() {
  const api_base_url = import.meta.env.VITE_API_BASE_URL?.trim();
  if (!api_base_url) {
    throw new Error("Set VITE_API_BASE_URL to connect to the jobs API.");
  }
  return api_base_url.replace(/\/+$/, "");
}

function is_record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function wait_for_poll(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("The request was cancelled.", "AbortError"));
      return;
    }
    const cleanup = () => signal.removeEventListener("abort", on_abort);
    const timeout = window.setTimeout(() => {
      cleanup();
      resolve();
    }, 3000);
    const on_abort = () => {
      window.clearTimeout(timeout);
      cleanup();
      reject(new DOMException("The request was cancelled.", "AbortError"));
    };
    signal.addEventListener("abort", on_abort, { once: true });
  });
}

async function api_request(
  path: string,
  token: string,
  options: RequestInit = {},
) {
  const headers = new Headers(options.headers);
  headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(new URL(`${get_api_base_url()}${path}`), {
    ...options,
    headers,
  });
  if (!response.ok) {
    const body = await response.text();
    let message = `Request failed (HTTP ${response.status}).`;
    if (body) {
      try {
        const parsed: unknown = JSON.parse(body);
        if (
          is_record(parsed) &&
          is_record(parsed.error) &&
          typeof parsed.error.message === "string"
        ) {
          message = parsed.error.message;
        }
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    }
    throw Object.assign(new Error(message), { status: response.status });
  }
  return response;
}

export async function list_cvs(token: string, signal?: AbortSignal) {
  const response = await api_request("/cvs", token, { signal });
  const result = (await response.json()) as { data: cv_record[] };
  return result.data;
}

export async function get_cv(
  token: string,
  cv_id: number,
  signal?: AbortSignal,
) {
  const response = await api_request(`/cvs/${cv_id}`, token, { signal });
  return (await response.json()) as cv_record;
}

export async function upload_cv(
  token: string,
  file: File,
  signal?: AbortSignal,
) {
  const form_data = new FormData();
  form_data.set("file", file);
  const response = await api_request("/cvs", token, {
    method: "POST",
    body: form_data,
    signal,
  });
  return (await response.json()) as Pick<cv_record, "id" | "status">;
}

export async function delete_cv(token: string, cv_id: number) {
  await api_request(`/cvs/${cv_id}`, token, { method: "DELETE" });
}

export async function get_cv_matches(
  token: string,
  cv_id: number,
  signal?: AbortSignal,
  page: number = 1,
  page_size: number = 100,
) {
  const response = await api_request(
    `/cvs/${cv_id}/matches?page=${page}&page_size=${page_size}`,
    token,
    { signal },
  );
  return (await response.json()) as {
    status: Exclude<match_status, "no_cv">;
    data: match_list_item[];
    pagination: {
      page: number;
      page_size: number;
      total: number;
      total_pages: number;
    };
  };
}

export async function get_job_match(
  token: string,
  job_id: number,
  signal?: AbortSignal,
) {
  const response = await api_request(`/jobs/${job_id}/match`, token, { signal });
  return (await response.json()) as job_match_response;
}

export async function get_saved_job(
  token: string,
  job_id: number,
  signal?: AbortSignal,
) {
  try {
    const response = await api_request(`/applications/${job_id}`, token, {
      signal,
    });
    return (await response.json()) as { job_id: number; status: string };
  } catch (error) {
    if (is_record(error) && error.status === 404) return null;
    throw error;
  }
}

export async function list_saved_job_ids(token: string, signal?: AbortSignal) {
  const response = await api_request("/applications", token, { signal });
  const result = (await response.json()) as {
    data: { job_id: number }[];
  };
  return result.data.map((application) => application.job_id);
}

export async function save_job(token: string, job_id: number) {
  const response = await api_request(`/applications/${job_id}`, token, {
    method: "PUT",
  });
  return (await response.json()) as { job_id: number; status: string };
}

export async function unsave_job(token: string, job_id: number) {
  await api_request(`/applications/${job_id}`, token, { method: "DELETE" });
}
