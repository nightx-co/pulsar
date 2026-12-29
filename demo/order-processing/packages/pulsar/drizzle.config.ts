import { configDotenv } from "dotenv";
import { defineConfig } from "drizzle-kit";
configDotenv();

export default defineConfig({
    dialect: "postgresql",
    dbCredentials: {
        url: process.env.DATABASE_URL!,
    },
});