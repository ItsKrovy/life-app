interface Env extends WorkerBindings {
  COORDINATOR_SECRET?: string;
  REPLICA_SECRET?: string;
  REPLICA_NAMESPACE?: string;
  BLOB_READ_WRITE_TOKEN?: string;
}
