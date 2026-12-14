import { useEffect, useState } from "react";
import Shell from "./Shell.jsx";
import { safeNext } from "./safe-next.js";
import { usePageMeta, useSession } from "./useSession.js";

export default function Login() {
  return (
    <Shell skip="Skip to log in">
      <LoginForm />
    </Shell>
  );
}

function LoginForm() {
  const session = useSession();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  usePageMeta("Log in — The Shop Notes");

  useEffect(() => {
    if (session.status !== "ready" || !session.username) return;
    const next = safeNext(new URLSearchParams(window.location.search).get("next"));
    window.location.replace(next);
  }, [session.status, session.username]);

  async function onSubmit(event) {
    event.preventDefault();
    if (pending) return;
    setError("");
    setPending(true);
    try {
      const response = await fetch("/api/login", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.error || "Invalid username or password.");
        setPending(false);
        return;
      }
      const next = safeNext(new URLSearchParams(window.location.search).get("next"));
      window.location.assign(next);
    } catch {
      setError("Sign-in is unavailable.");
      setPending(false);
    }
  }

  return (
    <section className="wrap auth-wrap">
      <div className="sheet auth-sheet">
        <p className="kicker">Account</p>
        <h1>Log in</h1>
        <form className="auth-form" onSubmit={onSubmit}>
          <label className="field" htmlFor="username">
            <span>Username</span>
            <input
              id="username"
              name="username"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
          </label>
          <label className="field" htmlFor="password">
            <span>Password</span>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
          <button className="button button-navy" type="submit" disabled={pending}>
            {pending ? "Checking" : "Log in"}
          </button>
        </form>
        <a className="text-link" href="/#intro">
          Back to the notes
        </a>
      </div>
    </section>
  );
}
