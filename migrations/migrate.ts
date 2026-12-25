import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

const { Pool } = pg;
const migrationsFolder = dirname(fileURLToPath(import.meta.url));

export async function runMigrations(databaseUrl = process.env.DATABASE_URL): Promise<void> {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required to run migrations");
  }
  const pool = new Pool({ connectionString: databaseUrl });
  const db = drizzle(pool);
  try {
    await migrate(db, { migrationsFolder });
  } finally {
    await pool.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.info("Running database migrations from", migrationsFolder);
  runMigrations()
    .then(() => {
      console.info("Database migrations completed");
    })
    .catch((error) => {
      console.error("Database migration failed:", error);
      process.exit(1);
    });
}
