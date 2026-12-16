import { benchProjects } from "./notes.js";

// Database cards win when any exist. An empty list and a failed load both keep the
// static drawings, so The Bench is not blank when storage is down or still empty.
export function chooseBenchCards(projects) {
  if (Array.isArray(projects) && projects.length > 0) {
    return { cards: projects, live: true };
  }
  return { cards: benchProjects, live: false };
}
