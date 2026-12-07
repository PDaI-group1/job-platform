import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";

type RegisterPageProps = {
  on_register: (nickname: string) => void;
};

export default function RegisterPage({ on_register }: RegisterPageProps) {
  const [nickname, set_nickname] = useState("");
  const navigate = useNavigate();

  function handle_submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    on_register(nickname);
    navigate("/jobs");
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
            autoComplete="nickname"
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
            required
          />

          <label htmlFor="register_password">Password</label>
          <input
            id="register_password"
            name="password"
            type="password"
            autoComplete="new-password"
            minLength={8}
            required
          />

          <button className="auth_submit" type="submit">
            Register
          </button>
        </form>

        <p className="auth_switch">
          Already have an account? <Link to="/login">Login</Link>
        </p>
      </section>
    </main>
  );
}
