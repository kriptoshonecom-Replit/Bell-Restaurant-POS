import express, { type Express, type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { Refusal } from "./lib/auth";
import { logger } from "./lib/logger";
import { handleWebCardStripeWebhook } from "./lib/web-card-checkouts";

const app: Express = express();

// The API is reached through the Replit reverse proxy; trust its forwarded client IP.
app.set("trust proxy", 1);

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(cors());
// Stripe signs the exact request bytes, so this route must run before JSON parsing.
app.post("/api/webhooks/stripe", express.raw({ type: "application/json" }), async (req, res, next) => {
  try {
    if (!Buffer.isBuffer(req.body)) {
      res.status(400).json({ error: "A raw Stripe event body is required." });
      return;
    }
    await handleWebCardStripeWebhook(req.body, req.header("stripe-signature"));
    res.status(200).json({ received: true });
  } catch (error) {
    next(error);
  }
});
// Room for a store logo, which is sent inside the request.
app.use(express.json({ limit: "600kb" }));
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);

// Refusals carry a message for the terminal; anything else stays private.
app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof Refusal) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  req.log.error({ error }, "Request failed");
  res.status(500).json({ error: "Something went wrong. Try again." });
});

export default app;
