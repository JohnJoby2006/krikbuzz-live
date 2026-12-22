CREATE TABLE fans (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, verifier TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'fan');
--> statement-breakpoint
CREATE TABLE logins (digest TEXT PRIMARY KEY, fan_id TEXT NOT NULL, expires_ms INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE advances (id INTEGER PRIMARY KEY, at_ms INTEGER NOT NULL);
