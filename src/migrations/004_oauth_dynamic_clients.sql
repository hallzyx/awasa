ALTER TABLE oauth_clients MODIFY COLUMN redirect_uri VARCHAR(512) COLLATE utf8mb4_bin NULL;
ALTER TABLE oauth_clients ADD COLUMN IF NOT EXISTS redirect_uris_json JSON NULL;
ALTER TABLE oauth_clients ADD COLUMN IF NOT EXISTS registration_policy ENUM('manual','gemini') NOT NULL DEFAULT 'manual';
ALTER TABLE oauth_clients ADD COLUMN IF NOT EXISTS client_secret_hash CHAR(64) NULL;
ALTER TABLE mcp_keys ADD COLUMN IF NOT EXISTS oauth_redirect_uri VARCHAR(512) COLLATE utf8mb4_bin NULL;
CREATE TABLE IF NOT EXISTS oauth_provider_policies (
  provider VARCHAR(32) PRIMARY KEY,
  enabled BOOLEAN NOT NULL DEFAULT FALSE
);
INSERT IGNORE INTO oauth_provider_policies (provider, enabled) VALUES ('gemini', FALSE);
