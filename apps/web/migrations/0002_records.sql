-- 3.3: queryable index of business records (documents stay the source of truth) and unique claims.
CREATE TABLE IF NOT EXISTS edgepress_records (key TEXT PRIMARY KEY, collection TEXT NOT NULL, id TEXT NOT NULL, ref TEXT, status TEXT, at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS edgepress_records_at ON edgepress_records (collection, at, key);
CREATE INDEX IF NOT EXISTS edgepress_records_ref ON edgepress_records (collection, ref, at, key);
CREATE INDEX IF NOT EXISTS edgepress_records_status ON edgepress_records (collection, status, at, key);
CREATE TABLE IF NOT EXISTS edgepress_claims (scope TEXT NOT NULL, key TEXT NOT NULL, owner TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (scope, key));
