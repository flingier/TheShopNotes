import { useEffect, useState } from "react";
import Shell from "./Shell.jsx";
import { usePageMeta, useSession } from "./useSession.js";

export default function Admin() {
  return (
    <Shell skip="Skip to admin">
      <AdminPanel />
    </Shell>
  );
}

function AdminPanel() {
  const session = useSession();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  usePageMeta("Admin — The Shop Notes");

  useEffect(() => {
    if (session.status === "ready" && !session.username) {
      window.location.replace("/login?next=%2Fadmin");
    }
  }, [session.status, session.username]);

  async function onLogout() {
    if (pending) return;
    setError("");
    setPending(true);
    try {
      const response = await fetch("/api/logout", {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        setError("Could not log out. Try again.");
        setPending(false);
        return;
      }
      window.location.assign("/");
    } catch {
      setError("Could not log out. Try again.");
      setPending(false);
    }
  }

  const username = session.status === "ready" ? session.username : null;

  return (
    <section className="wrap auth-wrap">
      <div className="sheet auth-sheet">
        <p className="kicker">Admin</p>
        <h1>Admin</h1>
        {username ? (
          <>
            <p className="summary">Logged in as {username}</p>
            <div className="actions">
              <button
                className="button button-line"
                type="button"
                onClick={onLogout}
                disabled={pending}
              >
                Log out
              </button>
            </div>
          </>
        ) : (
          <p className="summary">
            {session.status === "loading" ? "Checking session." : "Redirecting to log in."}
          </p>
        )}
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <a className="text-link" href="/#intro">
          Back to the notes
        </a>
      </div>
    </section>
  );
}
