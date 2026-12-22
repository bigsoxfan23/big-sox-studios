-- Task 12B. NOT applied to any database; applying it needs Greg's approval.
-- One row per group is the lock. It never expires by itself: see reconcile().
CREATE TABLE access_group_state (
 group_id TEXT PRIMARY KEY,
 status TEXT NOT NULL CHECK(status IN ('idle','busy','blocked')),
 holder TEXT,
 action TEXT CHECK(action IN ('add','remove')),
 email TEXT,
 writing INTEGER NOT NULL DEFAULT 0 CHECK(writing IN (0,1)),
 -- The exact list the last write asked for, stored before it is sent.
 target TEXT,
 since INTEGER,
 CHECK((status='idle') = (holder IS NULL))
) STRICT;
-- What the group should contain, apart from the placeholder address.
CREATE TABLE access_group_members (
 group_id TEXT NOT NULL REFERENCES access_group_state(group_id),
 email TEXT NOT NULL,
 PRIMARY KEY(group_id,email)
) STRICT;
CREATE TABLE access_group_log (
 id INTEGER PRIMARY KEY,
 group_id TEXT NOT NULL,
 holder TEXT NOT NULL,
 action TEXT NOT NULL,
 email TEXT NOT NULL,
 result TEXT NOT NULL,
 at INTEGER NOT NULL
) STRICT;
-- Writes whose arrival could not be confirmed. A late one can still change the group,
-- so these stay visible until the Owner explicitly settles them.
CREATE TABLE access_group_unsettled (
 op TEXT PRIMARY KEY,
 group_id TEXT NOT NULL,
 action TEXT NOT NULL,
 email TEXT NOT NULL,
 at INTEGER NOT NULL
) STRICT;
