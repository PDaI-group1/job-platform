import { Link, useLocation, useNavigate } from "react-router-dom";

type AppHeaderProps = {
  nickname: string | null;
  on_sign_out: () => void;
};

export default function AppHeader({
  nickname,
  on_sign_out,
}: AppHeaderProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const is_auth_page =
    location.pathname === "/login" || location.pathname === "/register";

  function sign_out() {
    on_sign_out();
    navigate("/jobs");
  }

  return (
    <header className="app_nav">
      <div className="app_nav_inner">
        <Link className="app_brand" to="/jobs">
          Job Board
        </Link>

        <nav className="account_actions" aria-label="Account">
          {nickname ? (
            <>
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
        </nav>
      </div>
    </header>
  );
}
