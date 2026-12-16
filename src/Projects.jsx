import { useEffect, useState } from "react";
import { channel } from "./notes.js";
import Shell from "./Shell.jsx";
import { api } from "./upload.js";
import { isAdminSession, useDocumentTitle, useSession } from "./useSession.js";

function Missing({ message = "That project is not available.", showIndex = false }) {
  return (
    <section className="wrap auth-wrap">
      <div className="sheet auth-sheet">
        <p className="kicker">Projects</p>
        <h1>Not in the book.</h1>
        <p className="summary">{message}</p>
        {showIndex ? (
          <a className="text-link" href="/projects">
            All projects
          </a>
        ) : (
          <a className="text-link" href="/#bench">
            The bench
          </a>
        )}
      </div>
    </section>
  );
}

export function ProjectList() {
  const [projects, setProjects] = useState(null);
  const [error, setError] = useState("");
  useDocumentTitle("Projects — The Shop Notes");

  useEffect(() => {
    const controller = new AbortController();
    api("/api/projects", { signal: controller.signal })
      .then((data) => setProjects(data.projects || []))
      .catch((err) => {
        if (err?.name === "AbortError") return;
        setError("Projects are unavailable.");
        setProjects([]);
      });
    return () => controller.abort();
  }, []);

  return (
    <Shell>
      <section className="wrap" id="projects">
        <div className="bench-head">
          <p className="kicker kicker-on-navy">The book</p>
          <h2>Projects</h2>
          <p>Public builds are open. Private ones stay with the signed-in owner.</p>
        </div>
        {error ? (
          <p className="banner" role="alert">
            {error}
          </p>
        ) : null}
        {projects && projects.length === 0 ? (
          <p className="waiting waiting-on-navy">No projects yet.</p>
        ) : null}
        <ul className="bench">
          {(projects || []).map((project) => (
            <li key={project.id} className="sheet card">
              <p className="kicker">{project.status === "preview" ? "Preview" : project.status === "private" ? "Private" : "Public"}</p>
              <h3>{project.title}</h3>
              {project.description ? <p className="copy">{project.description}</p> : null}
              <p className="waiting">
                {project.stepCount} {project.stepCount === 1 ? "step" : "steps"}
                {project.published ? " · On YouTube" : ""}
              </p>
              <a className="text-link" href={`/projects/${project.id}`}>
                Open
              </a>
            </li>
          ))}
        </ul>
      </section>
    </Shell>
  );
}

export function ProjectPage({ id }) {
  const session = useSession();
  const [project, setProject] = useState(null);
  const [missing, setMissing] = useState(false);
  useDocumentTitle(project ? `${project.title} — The Shop Notes` : "Project — The Shop Notes");

  useEffect(() => {
    const controller = new AbortController();
    setMissing(false);
    api(`/api/projects/${encodeURIComponent(id)}`, { signal: controller.signal })
      .then((data) => setProject(data.project))
      .catch((err) => {
        if (err?.name === "AbortError") return;
        setMissing(true);
      });
    return () => controller.abort();
  }, [id]);

  return (
    <Shell>
      {missing ? (
        <Missing showIndex={isAdminSession(session)} />
      ) : !project ? (
        <section className="wrap auth-wrap">
          <p className="waiting waiting-on-navy">Opening the project.</p>
        </section>
      ) : (
        <section className="wrap auth-wrap">
          <article className="sheet editor-sheet">
            <p className="kicker">
              {project.status === "preview" ? "Preview" : project.status === "private" ? "Private project" : "Project"}
            </p>
            <h1>{project.title}</h1>
            {project.description ? <p className="summary copy">{project.description}</p> : null}
            <ol className="step-read">
              {project.steps.map((step, index) => (
                <li key={step.id}>
                  <p className="kicker">Step {index + 1}</p>
                  <h2>{step.title || `Step ${index + 1}`}</h2>
                  {step.subtitle ? <p>{step.subtitle}</p> : null}
                </li>
              ))}
            </ol>
            {project.steps.length === 0 ? <p className="hint">No steps yet.</p> : null}
            {project.published && project.youtubeVideoId ? (
              <div className="frame project-frame">
                <iframe
                  src={`https://www.youtube-nocookie.com/embed/${project.youtubeVideoId}`}
                  title={`${channel.name} — ${project.title}`}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  referrerPolicy="strict-origin-when-cross-origin"
                  allowFullScreen
                />
              </div>
            ) : (
              <p className="hint">The finished video is not on YouTube yet.</p>
            )}
            <div className="link-row">
              {project.published && project.youtubeUrl ? (
                <a className="text-link" href={project.youtubeUrl} target="_blank" rel="noopener noreferrer">
                  Open on YouTube
                </a>
              ) : null}
              {session.username ? (
                <a className="text-link" href={`/admin/projects/${project.id}`}>
                  Edit
                </a>
              ) : null}
            </div>
          </article>
        </section>
      )}
    </Shell>
  );
}
