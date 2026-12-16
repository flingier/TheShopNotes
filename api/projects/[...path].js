import { handleProjects } from "../../lib/project-http.js";
import { projectRequestParts } from "../../lib/query.js";

export default function projectPath(req, res) {
  return handleProjects(req, res, projectRequestParts(req));
}
