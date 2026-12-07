import cors from "cors";
import express, { type Express } from "express";
import type { db_client } from "./db.ts";
import { error_handler, not_found_handler } from "./errors.ts";
import { create_application_router } from "./routes/application_routes.ts";
import { create_auth_router } from "./routes/auth_routes.ts";
import { create_cv_router } from "./routes/cv_routes.ts";
import { create_health_router } from "./routes/health_routes.ts";
import { create_job_router } from "./routes/job_routes.ts";
import { create_match_router } from "./routes/match_routes.ts";
import { create_stats_router } from "./routes/stats_routes.ts";

export type app_options = {
  db: db_client;
  cors_origins: string[];
};

// Builds the app without starting the server, so tests can call it directly.
export function create_app({ db, cors_origins }: app_options): Express {
  const app = express();

  app.disable("x-powered-by");
  app.use(
    cors({
      origin: cors_origins,
      methods: ["GET", "POST", "PUT", "DELETE"],
      allowedHeaders: ["Content-Type", "Authorization"],
    }),
  );
  // JSON bodies (auth, applications) are small; CV uploads are multipart.
  app.use(express.json({ limit: "16kb" }));

  app.use(create_health_router(db));
  app.use(create_job_router(db));
  app.use(create_stats_router(db));
  app.use(create_auth_router(db));
  app.use(create_cv_router(db));
  app.use(create_match_router(db));
  app.use(create_application_router(db));

  app.use(not_found_handler);
  app.use(error_handler);

  return app;
}
