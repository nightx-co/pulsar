import postgres from "postgres";
import { postgresConnectionURI } from "../../../infrastructure/lib/infra.js";

export const sql = postgres(postgresConnectionURI, { prepare : false });