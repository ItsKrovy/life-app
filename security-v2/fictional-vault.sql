-- Local fixture schema. Apply only to the disposable database created by the lab.
CREATE SCHEMA life_security_lab;
REVOKE ALL ON SCHEMA life_security_lab FROM PUBLIC;

CREATE TABLE life_security_lab.vault_wraps (
    account_id text NOT NULL CHECK (account_id = 'fictional'),
    key_epoch integer NOT NULL CHECK (key_epoch > 0),
    credential_revision integer NOT NULL CHECK (credential_revision > 0),
    kdf_profile integer NOT NULL CHECK (kdf_profile = 1),
    credential_salt bytea NOT NULL CHECK (octet_length(credential_salt) = 16),
    envelope text NOT NULL CHECK (envelope ~ '^1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{64}$'),
    PRIMARY KEY (account_id, key_epoch)
);

CREATE TABLE life_security_lab.fictional_balances (
    account_id text NOT NULL,
    key_epoch integer NOT NULL,
    revision integer NOT NULL CHECK (revision BETWEEN 1 AND 100),
    envelope text NOT NULL CHECK (envelope ~ '^1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{28,54}$'),
    nonce text GENERATED ALWAYS AS (split_part(envelope, '.', 2)) STORED,
    FOREIGN KEY (account_id, key_epoch) REFERENCES life_security_lab.vault_wraps (account_id, key_epoch),
    PRIMARY KEY (account_id, revision),
    UNIQUE (account_id, key_epoch, nonce)
);
