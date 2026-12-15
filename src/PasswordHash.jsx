import { useEffect, useRef, useState } from "react";
import Shell from "./Shell.jsx";
import { usePageMeta } from "./useSession.js";

export default function PasswordHash() {
  return (
    <Shell skip="Skip to the hash form">
      <HashForm />
    </Shell>
  );
}

function HashForm() {
  const outputRef = useRef(null);
  const [hash, setHash] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  usePageMeta("Password hash — The Shop Notes");

  useEffect(() => {
    if (!hash || !outputRef.current) return;
    outputRef.current.focus();
    outputRef.current.select();
  }, [hash]);

  async function onSubmit(event) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const submitted = form.password.value;
    form.password.value = "";
    setError("");
    setHash("");
    setPending(true);
    try {
      const response = await fetch("/api/password-hash", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ password: submitted }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || typeof data.hash !== "string") {
        setError(data.error || "Could not generate a hash.");
        setPending(false);
        return;
      }
      setHash(data.hash);
      setPending(false);
    } catch {
      setError("Could not generate a hash.");
      setPending(false);
    }
  }

  return (
    <section className="wrap auth-wrap">
      <div className="sheet auth-sheet">
        <p className="kicker">Setup</p>
        <h1>Password hash</h1>
        <p className="summary">
          Fill a password of at least 12 characters. The username is only there so a password
          manager can fill the form. Copy the hash into the admin password setting. This page does
          not change the current login.
        </p>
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
            />
          </label>
          <label className="field" htmlFor="password">
            <span>Password</span>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={256}
              required
            />
          </label>
          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
          <button className="button button-navy" type="submit" disabled={pending}>
            {pending ? "Generating" : "Generate hash"}
          </button>
        </form>
        {hash ? (
          <label className="field hash-output" htmlFor="password-hash-output">
            <span>Hash</span>
            <textarea
              ref={outputRef}
              id="password-hash-output"
              readOnly
              rows={3}
              spellCheck={false}
              value={hash}
              onFocus={(event) => event.currentTarget.select()}
            />
          </label>
        ) : null}
        <a className="text-link" href="/#intro">
          Back to the notes
        </a>
      </div>
    </section>
  );
}
