import Admin from "./Admin.jsx";
import { ErrorBoundary } from "./ErrorBoundary.jsx";
import Home from "./Home.jsx";
import Login from "./Login.jsx";
import PasswordHash from "./PasswordHash.jsx";
import Profile from "./Profile.jsx";
import ProjectEditor from "./ProjectEditor.jsx";
import { ProjectList, ProjectPage } from "./Projects.jsx";
import Shell from "./Shell.jsx";
import { SessionProvider } from "./useSession.js";

function pagePath() {
  const path = window.location.pathname.replace(/\/+$/, "");
  return path || "/";
}

function NotFound() {
  return (
    <Shell>
      <section className="wrap auth-wrap">
        <div className="sheet auth-sheet">
          <p className="kicker">Missing sheet</p>
          <h1>Not in the book.</h1>
          <a className="text-link" href="/">
            Back to the notes
          </a>
        </div>
      </section>
    </Shell>
  );
}

function Routes() {
  const path = pagePath();
  if (path === "/login") return <Login />;
  if (path === "/admin") return <Admin />;
  if (path === "/profile") return <Profile />;
  if (path === "/password-hash") return <PasswordHash />;
  if (path.startsWith("/admin/projects/")) {
    return <ProjectEditor id={decodeURIComponent(path.slice("/admin/projects/".length))} />;
  }
  if (path === "/projects") return <ProjectList />;
  if (path.startsWith("/projects/")) {
    return <ProjectPage id={decodeURIComponent(path.slice("/projects/".length))} />;
  }
  if (path === "/") return <Home />;
  return <NotFound />;
}

export default function App() {
  return (
    <SessionProvider>
      <ErrorBoundary>
        <Routes />
      </ErrorBoundary>
    </SessionProvider>
  );
}
