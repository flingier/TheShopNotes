import { handleProjects } from "../../lib/project-http.js";
import { pathParts } from "../../lib/query.js";

export default function projectPath(req, res) {
  return handleProjects(req, res, pathParts(req.query?.path));
}
