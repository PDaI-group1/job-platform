import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";

type LoginPageProps = {
  on_login: (nickname: string) => void;
};

export default function LoginPage({ on_login }: LoginPageProps) {
  const [nickname, set_nickname] = useState("");
  const navigate = useNavigate();

  function handle_submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    on_login(nickname);
    navigate("/jobs");
  }

  return (
    <main className="auth_page">
      <section className="auth_card">
        <h1>Welcome back</h1>
        <p className="auth_intro">Log in to your Job Board account.</p>

        <form className="auth_form" onSubmit={handle_submit}>
          <label htmlFor="login_nickname">Username</label>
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
            required
          />

          <button className="auth_submit" type="submit">
            Login
          </button>
        </form>

        <p className="auth_switch">
          New to Job Board? <Link to="/register">Create an account</Link>
        </p>
      </section>
    </main>
  );
}
