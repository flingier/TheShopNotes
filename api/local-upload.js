import { handleLocalUpload } from "../lib/upload-http.js";

export default function localUpload(req, res) {
  return handleLocalUpload(req, res);
}
