import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";

type AppHeaderProps = {
  nickname: string | null;
  auth_loading: boolean;
  auth_error: string | null;
  on_sign_out: () => Promise<void>;
};

export default function AppHeader({
  nickname,
  auth_loading,
  auth_error,
  on_sign_out,
}: AppHeaderProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const [sign_out_error, set_sign_out_error] = useState<string | null>(null);
  const is_auth_page =
    location.pathname === "/login" || location.pathname === "/register";

  async function sign_out() {
    set_sign_out_error(null);
    try {
      await on_sign_out();
      navigate("/jobs");
    } catch (error) {
      set_sign_out_error(
        error instanceof Error ? error.message : "Unable to log out.",
      );
    }
  }

  return (
    <header className="app_nav">
      <div className="app_nav_inner">
        <Link className="app_brand" to="/jobs">
          Job Board
        </Link>

        <nav className="account_actions" aria-label="Account">
          {auth_loading ? (
            <span role="status">Checking session...</span>
          ) : nickname ? (
            <>
              <Link className="nav_back_link" to="/cv">
                My CV
              </Link>
              <Link className="nav_back_link" to="/matches">
                My matches
              </Link>
              <span className="user_nickname">{nickname}</span>
              <button
                className="nav_button nav_button_secondary"
                type="button"
                onClick={sign_out}
              >
                Log out
              </button>
            </>
          ) : is_auth_page ? (
            <Link className="nav_back_link" to="/jobs">
              Back to jobs
            </Link>
          ) : (
            <>
              <Link
                className="nav_button nav_button_secondary"
                to="/login"
              >
                Login
              </Link>
              <Link className="nav_button nav_button_primary" to="/register">
                Register
              </Link>
            </>
          )}
          {(auth_error || sign_out_error) && (
            <span className="auth_nav_error" role="alert">
              {sign_out_error ?? auth_error}
            </span>
          )}
        </nav>
      </div>
    </header>
  );
}
