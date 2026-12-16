import { createContext, createElement, useCallback, useContext, useEffect, useState } from "react";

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

export function isAdminSession(session) {
  return session.status === "ready" && Boolean(session.username);
}

export function loggedOutSession() {
  return { status: "ready", username: null, passwordStore: null, signedOut: true };
}

export function sessionWaitMessage(session) {
  if (session.signedOut) return "Logging out.";
  if (session.status === "loading") return "Checking session.";
  return "Redirecting to log in.";
}

export async function requestLogout(fetchImpl = globalThis.fetch) {
  let response;
  try {
    response = await fetchImpl("/api/logout", {
      method: "POST",
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    });
  } catch {
    throw new Error("Could not log out. Try again.");
  }
  if (!response.ok) {
    let message = "Could not log out. Try again.";
    try {
      const data = await response.json();
      if (data && typeof data.error === "string" && data.error) message = data.error;
    } catch {
      message = "Could not log out. Try again.";
    }
    throw new Error(message);
  }
  return loggedOutSession();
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

  const signOut = useCallback(async () => {
    const next = await requestLogout();
    setSession(next);
    window.location.assign("/");
  }, []);

  return { ...session, signOut };
}

export function useRequireAdmin() {
  const session = useSession();
  useEffect(() => {
    if (session.signedOut) return;
    if (session.status !== "ready" || session.username) return;
    const next = encodeURIComponent(`${window.location.pathname}${window.location.search}`);
    window.location.replace(`/login?next=${next}`);
  }, [session.status, session.username, session.signedOut]);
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
