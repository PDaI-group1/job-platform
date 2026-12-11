import { useEffect, useRef, useState } from "react";
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  useParams,
} from "react-router-dom";
import "./App.css";
import AppHeader from "./components/app_header";
import JobsPage from "./pages/jobs_page";
import JobDetailsPage from "./pages/job_details_page";
import LoginPage from "./pages/login_page";
import RegisterPage from "./pages/register_page";
import CvPage from "./pages/cv_page";
import MatchesPage from "./pages/matches_page";
import {
  auth_api_error,
  get_current_user,
  login,
  logout,
  register,
  type auth_user,
} from "./services/auth_api";

const auth_storage_key = "job-platform:auth-token";
const mock_auth_storage_key = "job-platform:mock-nickname";

type app_session = {
  token: string;
  user: auth_user;
};

function JobDetailsRoute({ token }: { token: string | null }) {
  const { id } = useParams();
  return (
    <JobDetailsPage
      key={`${token ?? "guest"}:${id ?? ""}`}
      token={token}
    />
  );
}

function App() {
  const [session, set_session] = useState<app_session | null>(null);
  const [auth_loading, set_auth_loading] = useState(true);
  const [auth_error, set_auth_error] = useState<string | null>(null);
  const session_restore_controller = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    session_restore_controller.current = controller;
    const token = window.localStorage.getItem(auth_storage_key);
    window.localStorage.removeItem(mock_auth_storage_key);

    async function restore_session() {
      if (!token) {
        set_auth_loading(false);
        return;
      }

      try {
        const user = await get_current_user(token, controller.signal);
        set_session({ token, user });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof auth_api_error && error.status === 401) {
          window.localStorage.removeItem(auth_storage_key);
        } else {
          set_auth_error(
            error instanceof Error ? error.message : "Unable to restore session.",
          );
        }
      } finally {
        if (!controller.signal.aborted) set_auth_loading(false);
      }
    }

    void restore_session();
    return () => {
      controller.abort();
      if (session_restore_controller.current === controller) {
        session_restore_controller.current = null;
      }
    };
  }, []);

  function apply_session(result: { token: string; user: auth_user }) {
    session_restore_controller.current?.abort();
    window.localStorage.setItem(auth_storage_key, result.token);
    set_session({ token: result.token, user: result.user });
    set_auth_loading(false);
    set_auth_error(null);
  }

  async function sign_in(user_nickname: string, password: string) {
    const result = await login(user_nickname, password);
    apply_session(result);
  }

  async function sign_up(
    user_nickname: string,
    email: string,
    password: string,
  ) {
    const result = await register(user_nickname, email, password);
    apply_session(result);
  }

  async function sign_out() {
    try {
      if (session) await logout(session.token);
    } finally {
      window.localStorage.removeItem(auth_storage_key);
      set_session(null);
    }
  }

  return (
    <BrowserRouter>
      <AppHeader
        nickname={session?.user.nickname ?? null}
        auth_loading={auth_loading}
        auth_error={auth_error}
        on_sign_out={sign_out}
      />
      <Routes>
        <Route path="/" element={<Navigate to="/jobs" replace />} />
        <Route
          path="/jobs"
          element={
            <JobsPage
              key={session?.token ?? "guest"}
              token={session?.token ?? null}
            />
          }
        />
        <Route
          path="/jobs/:id"
          element={<JobDetailsRoute token={session?.token ?? null} />}
        />
        <Route
          path="/cv"
          element={
            <CvPage
              key={session?.token ?? "guest"}
              token={session?.token ?? null}
            />
          }
        />
        <Route
          path="/matches"
          element={
            <MatchesPage
              key={session?.token ?? "guest"}
              token={session?.token ?? null}
            />
          }
        />
        <Route
          path="/login"
          element={<LoginPage on_login={sign_in} />}
        />
        <Route
          path="/register"
          element={<RegisterPage on_register={sign_up} />}
        />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
