import { handleBench } from "../lib/project-http.js";

export default function bench(req, res) {
  return handleBench(req, res);
}
