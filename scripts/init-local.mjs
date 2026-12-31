import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";

const path = new URL("../.env", import.meta.url);
const values = [
  "DB_PASSWORD",
  "MYSQL_ROOT_PASSWORD",
  "AUTH_CODE_PEPPER",
  "VAULT_ENCRYPTION_KEY",
].map((name) => name + "=" + randomBytes(32).toString("base64"));
try {
  writeFileSync(path, values.join("\n") + "\n", { flag: "wx", mode: 0o600 });
  console.log("Local .env created. Keep it private and back it up.");
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  console.log("Existing .env preserved. Check required variables in .env.example.");
}
