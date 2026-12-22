CREATE TABLE timeline (id INTEGER PRIMARY KEY, start_ms INTEGER NOT NULL, tape TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE chat (id INTEGER PRIMARY KEY, author TEXT NOT NULL, name TEXT NOT NULL, text TEXT NOT NULL, ts INTEGER NOT NULL);
--> statement-breakpoint
CREATE INDEX recent ON chat(author,ts);
--> statement-breakpoint
CREATE TABLE picks (uid TEXT NOT NULL, name TEXT NOT NULL, innings INTEGER NOT NULL, over INTEGER NOT NULL, bucket TEXT NOT NULL, points INTEGER, PRIMARY KEY (uid, innings, over));
--> statement-breakpoint
CREATE INDEX open_picks ON picks(points);
