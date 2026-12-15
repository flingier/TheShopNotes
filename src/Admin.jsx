import { useEffect, useState } from "react";
import Shell from "./Shell.jsx";
import { api } from "./upload.js";
import { usePageMeta, useRequireAdmin } from "./useSession.js";

const STATUS = {
  idle: "Not rendered",
  queued: "Queued",
  rendering: "Rendering",
  preview: "Ready for preview",
  failed: "Failed",
  publishing: "Publishing",
  published: "Published",
};

export default function Admin() {
  return (
    <Shell skip="Skip to admin">
      <AdminHome />
    </Shell>
  );
}

function AdminHome() {
  const session = useRequireAdmin();
  const [projects, setProjects] = useState(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState("private");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  usePageMeta("Admin — The Shop Notes");

  useEffect(() => {
    if (session.status !== "ready" || !session.username) return;
    let active = true;
    api("/api/projects")
      .then((data) => {
        if (active) setProjects(data.projects || []);
      })
      .catch((err) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, [session.status, session.username]);

  async function onCreate(event) {
    event.preventDefault();
    if (pending) return;
    setError("");
    setPending(true);
    try {
      const data = await api("/api/projects", {
        method: "POST",
        body: JSON.stringify({ title, description, visibility }),
      });
      window.location.assign(`/admin/projects/${data.project.id}`);
    } catch (err) {
      setError(err.message);
      setPending(false);
    }
  }

  async function onLogout() {
    setError("");
    setPending(true);
    try {
      const response = await fetch("/api/logout", {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error("Could not log out. Try again.");
      window.location.assign("/");
    } catch (err) {
      setError(err.message);
      setPending(false);
    }
  }

  if (!session.username) {
    return (
      <section className="wrap auth-wrap">
        <div className="sheet auth-sheet">
          <p className="kicker">Admin</p>
          <h1>Admin</h1>
          <p className="summary">
            {session.status === "loading" ? "Checking session." : "Redirecting to log in."}
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="wrap auth-wrap">
      <div className="sheet editor-sheet">
        <p className="kicker">Admin</p>
        <h1>Projects</h1>
        <p className="summary">Logged in as {session.username}</p>
        <form className="auth-form" onSubmit={onCreate}>
          <label className="field" htmlFor="new-title">
            <span>Title</span>
            <input
              id="new-title"
              required
              maxLength={120}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <label className="field" htmlFor="new-description">
            <span>Description</span>
            <textarea
              id="new-description"
              maxLength={4000}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>
          <label className="field" htmlFor="new-visibility">
            <span>Visibility</span>
            <select
              id="new-visibility"
              value={visibility}
              onChange={(event) => setVisibility(event.target.value)}
            >
              <option value="private">Private</option>
              <option value="public">Public</option>
            </select>
          </label>
          <button className="button button-navy" type="submit" disabled={pending}>
            Create project
          </button>
        </form>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <ul className="project-index">
          {(projects || []).map((project) => (
            <li key={project.id}>
              <a href={`/admin/projects/${project.id}`}>{project.title}</a>
              <span>
                {project.visibility} · {STATUS[project.renderStatus] || project.renderStatus}
                {project.stale ? " · sources changed" : ""}
              </span>
            </li>
          ))}
        </ul>
        {projects && projects.length === 0 ? <p className="hint">No projects yet.</p> : null}
        <div className="actions">
          <button className="button button-line" type="button" onClick={onLogout} disabled={pending}>
            Log out
          </button>
        </div>
      </div>
    </section>
  );
}
