import { createContext, createElement, useContext, useEffect, useState } from "react";

const SessionContext = createContext(null);

export function SessionProvider({ children }) {
  const session = useSessionLoader();
  return createElement(SessionContext.Provider, { value: session }, children);
}

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error("SessionProvider is missing.");
  return session;
}

function useSessionLoader() {
  const [session, setSession] = useState({ status: "loading", username: null, passwordStore: null });

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    fetch("/api/session", {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) return { authenticated: false };
        return response.json();
      })
      .then((data) => {
        if (!active) return;
        const username =
          data && data.authenticated && typeof data.username === "string"
            ? data.username
            : null;
        const passwordStore =
          username && data.passwordStore === "unconfigured" ? "unconfigured" : username ? "ready" : null;
        setSession({ status: "ready", username, passwordStore });
      })
      .catch((error) => {
        if (!active || error?.name === "AbortError") return;
        setSession({ status: "ready", username: null, passwordStore: null });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  return session;
}

export function useRequireAdmin() {
  const session = useSession();
  useEffect(() => {
    if (session.status !== "ready" || session.username) return;
    const next = encodeURIComponent(`${window.location.pathname}${window.location.search}`);
    window.location.replace(`/login?next=${next}`);
  }, [session.status, session.username]);
  return session;
}

export function useDocumentTitle(title) {
  useEffect(() => {
    const previous = document.title;
    document.title = title;
    return () => {
      document.title = previous;
    };
  }, [title]);
}

export function usePageMeta(title) {
  useEffect(() => {
    const previous = document.title;
    document.title = title;
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex";
    document.head.append(robots);
    return () => {
      document.title = previous;
      robots.remove();
    };
  }, [title]);
}
