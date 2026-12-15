import { handleProjects } from "../lib/project-http.js";

export default function projects(req, res) {
  return handleProjects(req, res, []);
}
