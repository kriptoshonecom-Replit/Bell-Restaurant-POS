import { Readable } from "node:stream";
import { RequestMenuImageUploadBody, RequestMenuImageUploadResponse } from "@workspace/api-zod";
import { Router, type IRouter, type RequestHandler } from "express";
import { isAdmin, requireStaff, staffOf } from "../lib/auth";
import { ObjectNotFoundError, ObjectStorageService } from "../lib/objectStorage";

const router: IRouter = Router();
const storage = new ObjectStorageService();

const managerOrAdmin: RequestHandler = (req, res, next) => {
  if (isAdmin(req)) {
    next();
    return;
  }
  requireStaff(req, res, () => {
    if (!staffOf(res).isManager) {
      res.status(403).json({ error: "Manager account required." });
      return;
    }
    next();
  });
};

router.post("/storage/uploads/request-url", managerOrAdmin, async (req, res): Promise<void> => {
  const input = RequestMenuImageUploadBody.safeParse(req.body);
  if (!input.success || input.data.contentType !== "image/jpeg") {
    res.status(400).json({ error: "Choose a JPEG image no larger than 200 KB." });
    return;
  }
  try {
    const uploadURL = await storage.getObjectEntityUploadURL();
    const objectPath = storage.normalizeObjectEntityPath(uploadURL);
    res.json(RequestMenuImageUploadResponse.parse({ uploadURL, objectPath }));
  } catch (error) {
    req.log.error({ err: error }, "Could not request product image upload URL");
    res.status(503).json({ error: "Image storage is not available. Try again later." });
  }
});

// Product images are intentionally public; object paths are unguessable and only
// returned to authenticated managers after creating an upload URL.
router.get("/storage/objects/*path", async (req, res): Promise<void> => {
  try {
    const raw = req.params.path;
    const wildcardPath = Array.isArray(raw) ? raw.join("/") : raw;
    if (!wildcardPath.startsWith("uploads/")) {
      res.status(404).json({ error: "Object not found." });
      return;
    }
    const file = await storage.getObjectEntityFile(`/objects/${wildcardPath}`);
    const response = await storage.downloadObject(file, 31_536_000);
    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (response.body) {
      Readable.fromWeb(response.body as ReadableStream<Uint8Array>).pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    if (error instanceof ObjectNotFoundError) {
      res.status(404).json({ error: "Object not found." });
      return;
    }
    req.log.error({ err: error }, "Could not serve product image");
    res.status(500).json({ error: "Could not load product image." });
  }
});

export default router;
