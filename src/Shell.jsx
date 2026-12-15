import { channel } from "./notes.js";
import { useSession } from "./useSession.js";

function pagePath() {
  const path = window.location.pathname.replace(/\/+$/, "");
  return path || "/";
}

export default function Shell({ children, skip = "Skip to the notes" }) {
  const session = useSession();
  const path = pagePath();
  const onHome = path === "/";
  const onProjects = path === "/projects" || path.startsWith("/projects/");
  const onAdmin = path === "/admin" || path.startsWith("/admin/");
  const loggedIn = session.status === "ready" && Boolean(session.username);
  const authHref = loggedIn ? "/admin" : "/login";
  const authLabel = loggedIn ? "Admin" : "Log in";
  const authCurrent = (path === "/login" && !loggedIn) || (onAdmin && loggedIn);

  return (
    <>
      <a className="skip" href="#content">
        {skip}
      </a>
      <header className="site-header">
        <div className="wrap header-row">
          <a className="brand" href={onHome ? "#top" : "/#top"}>
            <img src="/logo.jpg" alt="" width="56" height="56" />
            <span>
              <strong>{channel.name}</strong>
              <em>{channel.mark}</em>
            </span>
          </a>
          <nav className="nav" aria-label="Page">
            <a href={onHome ? "#intro" : "/#intro"}>Notes</a>
            <a href={onHome ? "#bench" : "/#bench"}>The bench</a>
            <a href="/projects" aria-current={onProjects ? "page" : undefined}>
              Projects
            </a>
            <a href={authHref} aria-current={authCurrent ? "page" : undefined}>
              {authLabel}
            </a>
            <a
              className="button button-gold"
              href={channel.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              Watch on YouTube
            </a>
          </nav>
        </div>
      </header>

      <main id="content">{children}</main>

      <footer className="site-footer">
        <div className="wrap footer-row">
          <a className="brand" href={onHome ? "#top" : "/#top"}>
            <img src="/logo.jpg" alt="" width="48" height="48" />
            <span>
              <strong>{channel.name}</strong>
              <em>{channel.mark}</em>
            </span>
          </a>
          <a
            className="handle"
            href={channel.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            {channel.handle}
          </a>
        </div>
      </footer>
    </>
  );
}
