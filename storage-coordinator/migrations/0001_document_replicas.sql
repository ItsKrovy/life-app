CREATE TABLE document_replicas (
  replica_key TEXT PRIMARY KEY NOT NULL,
  snapshot TEXT NOT NULL CHECK (json_valid(snapshot))
) STRICT;
