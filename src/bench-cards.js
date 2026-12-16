import { benchProjects } from "./notes.js";

// Database cards win when any exist. An empty list and a failed load both keep the
// static drawings, so The Bench is not blank when storage is down or still empty.
export function chooseBenchCards(projects) {
  if (Array.isArray(projects) && projects.length > 0) {
    return { cards: projects, live: true };
  }
  return { cards: benchProjects, live: false };
}

export function benchCardActions(card, { live = false, admin = false } = {}) {
  if (!live || !card || typeof card.id !== "string" || card.id === "") {
    return { openHref: null, editHref: null };
  }
  const openHref = card.status === "public" ? `/projects/${card.id}` : null;
  const editHref =
    admin && (card.status === "public" || card.status === "preview")
      ? `/admin/projects/${card.id}`
      : null;
  return { openHref, editHref };
}
