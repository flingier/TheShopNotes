import { benchProjects } from "./notes.js";

// Database cards win when any exist. An empty list and a failed load both keep the static workshop cards.
export function chooseBenchCards(projects) {
  if (Array.isArray(projects) && projects.length > 0) {
    return { cards: projects, live: true };
  }
  return { cards: benchProjects, live: false };
}
