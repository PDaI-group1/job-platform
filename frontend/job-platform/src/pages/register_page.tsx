import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";

type RegisterPageProps = {
  on_register: (
    nickname: string,
    email: string,
    password: string,
  ) => Promise<void>;
};

export default function RegisterPage({ on_register }: RegisterPageProps) {
  const [nickname, set_nickname] = useState("");
  const [email, set_email] = useState("");
  const [password, set_password] = useState("");
  const [submitting, set_submitting] = useState(false);
  const [error, set_error] = useState<string | null>(null);
  const navigate = useNavigate();

  async function handle_submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    set_submitting(true);
    set_error(null);

    try {
      await on_register(nickname.trim(), email.trim(), password);
      navigate("/jobs");
    } catch (request_error) {
      set_error(
        request_error instanceof Error
          ? request_error.message
          : "Unable to create your account.",
      );
    } finally {
      set_submitting(false);
    }
  }

  return (
    <main className="auth_page">
      <section className="auth_card">
        <h1>Create an account</h1>
        <p className="auth_intro">Join Job Board to get started.</p>

        <form className="auth_form" onSubmit={handle_submit}>
          <label htmlFor="register_nickname">Username</label>
          <input
            id="register_nickname"
            name="nickname"
            type="text"
            autoComplete="username"
            minLength={3}
            maxLength={30}
            value={nickname}
            onChange={(event) => set_nickname(event.target.value)}
            required
          />

          <label htmlFor="register_email">Email</label>
          <input
            id="register_email"
            name="email"
            type="email"
            autoComplete="email"
            maxLength={254}
            value={email}
            onChange={(event) => set_email(event.target.value)}
            required
          />

          <label htmlFor="register_password">Password</label>
          <input
            id="register_password"
            name="password"
            type="password"
            autoComplete="new-password"
            minLength={8}
            maxLength={128}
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
            {submitting ? "Creating account..." : "Register"}
          </button>
        </form>

        <p className="auth_switch">
          Already have an account? <Link to="/login">Login</Link>
        </p>
      </section>
    </main>
  );
}
