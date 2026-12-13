CREATE TABLE IF NOT EXISTS game_friendships (
      account_low CHAR(36) NOT NULL,
      account_high CHAR(36) NOT NULL,
      requester_id CHAR(36) NOT NULL,
      status VARCHAR(10) NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (account_low,account_high),
      INDEX friend_high (account_high)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS game_profiles (
      account_id CHAR(36) PRIMARY KEY,
      avatar TEXT NOT NULL,
      bio VARCHAR(120) NOT NULL,
      settings TEXT NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS game_accounts (
      id CHAR(36) PRIMARY KEY,
      username VARCHAR(24) NOT NULL UNIQUE,
      display_name VARCHAR(32) NOT NULL,
      password_hash VARCHAR(192) NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS game_sessions (
      token_hash CHAR(64) PRIMARY KEY,
      account_id CHAR(36) NOT NULL,
      expires_at BIGINT NOT NULL,
      INDEX session_account (account_id),
      INDEX session_expiry (expires_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS game_matches (
      id CHAR(36) PRIMARY KEY,
      mode VARCHAR(12) NOT NULL,
      winner INT NOT NULL,
      duration_seconds INT NOT NULL,
      finished_at BIGINT NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS game_match_players (
      match_id CHAR(36) NOT NULL,
      slot INT NOT NULL,
      account_id CHAR(36),
      player_name VARCHAR(32) NOT NULL,
      PRIMARY KEY (match_id, slot),
      INDEX player_history (account_id, match_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS game_collections (
  account_id VARCHAR(36) PRIMARY KEY,
  medals INT NOT NULL,
  selected VARCHAR(24) NOT NULL,
  owned TEXT NOT NULL
) CHARACTER SET utf8mb4;
CREATE TABLE IF NOT EXISTS game_collection_rewards (
  match_id VARCHAR(36) NOT NULL,
  account_id VARCHAR(36) NOT NULL,
  medals INT NOT NULL,
  PRIMARY KEY (match_id, account_id)
) CHARACTER SET utf8mb4;
