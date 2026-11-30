import serverless from "serverless-http";
import { create_app } from "./app.ts";
import { load_config } from "./config.ts";
import { create_pool } from "./db.ts";

const config = load_config();
const pool = create_pool(config.database_url, 2);
const app = create_app({ db: pool, cors_origins: config.cors_origins });

export const handler = serverless(app);
