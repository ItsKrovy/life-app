interface Env extends Omit<WorkerBindings, "BOOTSTRAP_PROVIDER" | "STORAGE_MODE" | "DOCUMENTS_D1"> {
  DOCUMENTS_D1?: D1Database;
  COORDINATOR_SECRET?: string;
  REPLICA_SECRET?: string;
  BOOTSTRAP_PROVIDER?: "blob" | "supabase";
  STORAGE_MODE?: "bootstrap" | "live";
  BLOB_READ_WRITE_TOKEN?: string;
}
