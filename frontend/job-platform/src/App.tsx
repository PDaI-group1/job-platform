import { useState } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import "./App.css";
import AppHeader from "./components/app_header";
import JobsPage from "./pages/jobs_page";
import JobDetailsPage from "./pages/job_details_page";
import LoginPage from "./pages/login_page";
import RegisterPage from "./pages/register_page";

const auth_storage_key = "job-platform:mock-nickname";

function App() {
  const [nickname, set_nickname] = useState<string | null>(() =>
    window.localStorage.getItem(auth_storage_key),
  );

  function sign_in(user_nickname: string) {
    const normalized_nickname = user_nickname.trim();
    window.localStorage.setItem(auth_storage_key, normalized_nickname);
    set_nickname(normalized_nickname);
  }

  function sign_out() {
    window.localStorage.removeItem(auth_storage_key);
    set_nickname(null);
  }

  return (
    <BrowserRouter>
      <AppHeader nickname={nickname} on_sign_out={sign_out} />
      <Routes>
        <Route path="/" element={<Navigate to="/jobs" replace />} />
        <Route path="/jobs" element={<JobsPage />} />
        <Route path="/jobs/:id" element={<JobDetailsPage />} />
        <Route
          path="/login"
          element={<LoginPage on_login={sign_in} />}
        />
        <Route
          path="/register"
          element={<RegisterPage on_register={sign_in} />}
        />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
