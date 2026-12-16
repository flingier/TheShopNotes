import { useEffect, useRef, useState } from "react";
import Shell from "./Shell.jsx";
import { sessionWaitMessage, usePageMeta, useSession } from "./useSession.js";

const STORE_UNCONFIGURED =
  "A private Vercel Blob store is not connected, so a new password cannot be saved on this deployment yet. Set BLOB_ACCESS=private, or connect a store so BLOB_STORE_ID is set.";

export default function Profile() {
  return (
    <Shell skip="Skip to profile">
      <ProfilePanel />
    </Shell>
  );
}

function ProfilePanel() {
  const session = useSession();
  const dialogRef = useRef(null);
  const changeButtonRef = useRef(null);
  const currentRef = useRef(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [formError, setFormError] = useState("");
  const [success, setSuccess] = useState("");
  const [pending, setPending] = useState(false);
  usePageMeta("Profile — The Shop Notes");

  useEffect(() => {
    if (session.signedOut) return;
    if (session.status === "ready" && !session.username) {
      window.location.replace("/login?next=%2Fprofile");
    }
  }, [session.status, session.username, session.signedOut]);

  function openModal() {
    setFormError("");
    setSuccess("");
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    dialogRef.current?.showModal();
    currentRef.current?.focus();
  }

  function onDialogClose() {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setFormError("");
    setPending(false);
    changeButtonRef.current?.focus();
  }

  function onBackdrop(event) {
    if (event.target === dialogRef.current) dialogRef.current.close();
  }

  async function onSubmit(event) {
    event.preventDefault();
    if (pending) return;
    const problem = validate(currentPassword, newPassword, confirmPassword);
    if (problem) {
      setFormError(problem);
      return;
    }
    setFormError("");
    setPending(true);
    try {
      const response = await fetch("/api/change-password", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 401 && data.error === "Sign in again to change the password.") {
        window.location.assign("/login?next=%2Fprofile");
        return;
      }
      if (!response.ok) {
        setFormError(data.error || "The new password could not be saved. The current password is unchanged.");
        setPending(false);
        return;
      }
      setSuccess("Password changed. You are still signed in.");
      setPending(false);
      dialogRef.current?.close();
    } catch {
      setFormError("The new password could not be saved. The current password is unchanged.");
      setPending(false);
    }
  }

  const username = session.status === "ready" ? session.username : null;

  return (
    <section className="wrap auth-wrap">
      <div className="sheet auth-sheet">
        <p className="kicker">Account</p>
        <h1>Profile</h1>
        {username ? (
          <>
            <p className="summary">Signed in as {username}.</p>
            {session.passwordStore === "unconfigured" ? (
              <p className="form-note" role="status">
                {STORE_UNCONFIGURED}
              </p>
            ) : null}
            {success ? (
              <p className="form-success" role="status">
                {success}
              </p>
            ) : null}
            <div className="actions">
              <button
                ref={changeButtonRef}
                className="button button-navy"
                type="button"
                onClick={openModal}
              >
                Change password
              </button>
            </div>
          </>
        ) : (
          <p className="summary">
            {sessionWaitMessage(session)}
          </p>
        )}
        <a className="text-link" href="/admin">
          Admin
        </a>
      </div>
      <dialog
        ref={dialogRef}
        className="modal"
        aria-labelledby="change-password-title"
        onClose={onDialogClose}
        onClick={onBackdrop}
      >
        <div className="sheet auth-sheet modal-sheet">
          <p className="kicker">Account</p>
          <h2 id="change-password-title">Change password</h2>
          <form className="auth-form" noValidate onSubmit={onSubmit}>
            <label className="field" htmlFor="current-password">
              <span>Current password</span>
              <input
                ref={currentRef}
                id="current-password"
                name="currentPassword"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                required
              />
            </label>
            <label className="field" htmlFor="new-password">
              <span>New password</span>
              <input
                id="new-password"
                name="newPassword"
                type="password"
                autoComplete="new-password"
                aria-describedby="new-password-hint"
                minLength={8}
                maxLength={256}
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                required
              />
            </label>
            <p className="field-hint" id="new-password-hint">
              At least 8 characters. This browser stays signed in.
            </p>
            <label className="field" htmlFor="confirm-password">
              <span>Confirm new password</span>
              <input
                id="confirm-password"
                name="confirmPassword"
                type="password"
                autoComplete="new-password"
                minLength={8}
                maxLength={256}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
              />
            </label>
            {formError ? (
              <p className="form-error" role="alert">
                {formError}
              </p>
            ) : null}
            <div className="modal-actions">
              <button className="button button-navy" type="submit" disabled={pending}>
                {pending ? "Saving" : "Save password"}
              </button>
              <button
                className="button button-line"
                type="button"
                onClick={() => dialogRef.current?.close()}
                disabled={pending}
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      </dialog>
    </section>
  );
}

function validate(current, next, confirm) {
  if (!current) return "Current password is incorrect.";
  if (next.length < 8) return "Use at least 8 characters.";
  if (next.length > 256 || confirm.length > 256) return "Use at most 256 characters.";
  if (next !== confirm) return "New password and confirmation do not match.";
  return "";
}
