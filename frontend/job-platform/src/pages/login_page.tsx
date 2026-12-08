import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";

type LoginPageProps = {
  on_login: (nickname: string, password: string) => Promise<void>;
};

export default function LoginPage({ on_login }: LoginPageProps) {
  const [nickname, set_nickname] = useState("");
  const [password, set_password] = useState("");
  const [submitting, set_submitting] = useState(false);
  const [error, set_error] = useState<string | null>(null);
  const navigate = useNavigate();

  async function handle_submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    set_submitting(true);
    set_error(null);

    try {
      await on_login(nickname.trim(), password);
      navigate("/jobs");
    } catch (request_error) {
      set_error(
        request_error instanceof Error
          ? request_error.message
          : "Unable to log in.",
      );
    } finally {
      set_submitting(false);
    }
  }

  return (
    <main className="auth_page">
      <section className="auth_card">
        <h1>Welcome back</h1>
        <p className="auth_intro">Log in to your Job Board account.</p>

        <form className="auth_form" onSubmit={handle_submit}>
          <label htmlFor="login_nickname">Username or email</label>
          <input
            id="login_nickname"
            name="nickname"
            type="text"
            autoComplete="username"
            value={nickname}
            onChange={(event) => set_nickname(event.target.value)}
            required
          />

          <label htmlFor="login_password">Password</label>
          <input
            id="login_password"
            name="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => set_password(event.target.value)}
            required
          />

          {error && (
            <p className="auth_error" role="alert">
              {error}
            </p>
          )}

          <button className="auth_submit" type="submit" disabled={submitting}>
            {submitting ? "Logging in..." : "Login"}
          </button>
        </form>

        <p className="auth_switch">
          New to Job Board? <Link to="/register">Create an account</Link>
        </p>
      </section>
    </main>
  );
}
