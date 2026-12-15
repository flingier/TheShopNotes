import { useEffect, useRef, useState } from "react";
import { channel } from "./notes.js";
import { useSession } from "./useSession.js";

function AdminMenu({ path }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const onAdminArea = path === "/admin" || path.startsWith("/admin/");
  const onProfile = path === "/profile";
  const inAdmin = onAdminArea || onProfile;

  useEffect(() => {
    if (!open) return undefined;
    function onKey(event) {
      if (event.key === "Escape") setOpen(false);
    }
    function onPointer(event) {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  return (
    <div
      className="nav-menu"
      ref={rootRef}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button
        type="button"
        className={inAdmin ? "nav-menu-button is-current" : "nav-menu-button"}
        aria-expanded={open}
        aria-controls="admin-menu"
        aria-haspopup="menu"
        onClick={() => setOpen((value) => !value)}
      >
        Admin
      </button>
      {open ? (
        <div id="admin-menu" className="nav-menu-panel" role="menu">
          <a role="menuitem" href="/admin" aria-current={onAdminArea ? "page" : undefined}>
            Projects
          </a>
          <a role="menuitem" href="/profile" aria-current={onProfile ? "page" : undefined}>
            Profile
          </a>
        </div>
      ) : null}
    </div>
  );
}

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
            {loggedIn ? (
              <AdminMenu path={path} />
            ) : (
              <a href={authHref} aria-current={authCurrent ? "page" : undefined}>
                {authLabel}
              </a>
            )}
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
