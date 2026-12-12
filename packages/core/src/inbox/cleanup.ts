import { type DB, audit } from "../db.js";
import { secrets } from "../secrets.js";
import { inboxSecretKey } from "./connectors.js";

/** Keep the rows as a cleanup ledger so an interrupted Keychain cleanup can be retried. */
export function purgeCustomerSecrets(db: DB, personaId: string): void {
  const connections = db.prepare("SELECT id FROM customer_connections WHERE persona_id=?").all(personaId) as {
    id: string;
  }[];
  db.prepare("UPDATE customer_connections SET enabled=0 WHERE persona_id=?").run(personaId);
  try {
    for (const connection of connections) {
      const customers = db
        .prepare("SELECT customer_hash FROM customer_conversations WHERE connection_id=?")
        .all(connection.id) as { customer_hash: string }[];
      for (const customer of customers)
        secrets().delete(inboxSecretKey(connection.id, `customer.${customer.customer_hash}`));
      for (const field of ["verifyToken", "appSecret", "token", "salt"])
        secrets().delete(inboxSecretKey(connection.id, field));
    }
  } catch {
    throw new Error("Rahasia kotak masuk belum dapat dihapus. Periksa Keychain Mac, lalu sinkronkan ulang.");
  }
  if (connections.length) audit(db, "owner", "inbox.secrets-purged", personaId);
}
