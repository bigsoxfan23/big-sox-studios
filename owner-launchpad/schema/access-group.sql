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
 step TEXT NOT NULL UNIQUE,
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
 at INTEGER NOT NULL,
 -- Acknowledged by the Owner. Kept: the write may still arrive.
 settled_at INTEGER
) STRICT;
-- Approved members whose group entry a removal found missing and dropped from the
-- record. They are not added again without a separate Owner approval.
CREATE TABLE access_group_dropped (
 id INTEGER PRIMARY KEY,
 group_id TEXT NOT NULL,
 email TEXT NOT NULL,
 holder TEXT NOT NULL,
 at INTEGER NOT NULL,
 cleared_at INTEGER
) STRICT;
-- One open review per address, however many times the loss is noticed.
CREATE UNIQUE INDEX access_group_dropped_open ON access_group_dropped(group_id,email) WHERE cleared_at IS NULL;
-- Who MAY be put in the group: an approved member with no open review for it. Every group
-- write, record, unlock and status uses this. A group that is not set up has nobody.
CREATE VIEW access_eligible AS SELECT s.group_id AS group_id, m.recipient AS email
 FROM access_group_state s JOIN members m
 WHERE m.role='member' AND m.status IN ('pending','active')
 AND NOT EXISTS(SELECT 1 FROM access_group_dropped d WHERE d.group_id=s.group_id AND d.email=m.recipient AND d.cleared_at IS NULL);
-- Who HAS access now: eligible, and the group change was confirmed and recorded. The
-- sign-in check and every Members app request use this one rule.
CREATE VIEW access_provisioned AS SELECT e.group_id AS group_id, e.email AS email
 FROM access_eligible e JOIN access_group_members g ON g.group_id=e.group_id AND g.email=e.email;
-- Changes whenever approvals or group records change, so a status read can tell
-- whether it saw one consistent picture.
CREATE TABLE access_revision (id INTEGER PRIMARY KEY CHECK(id=1), n INTEGER NOT NULL) STRICT;
INSERT INTO access_revision(id,n) VALUES(1,0);
CREATE TRIGGER members_revision_insert AFTER INSERT ON members BEGIN UPDATE access_revision SET n=n+1 WHERE id=1; END;
CREATE TRIGGER members_revision_update AFTER UPDATE ON members BEGIN UPDATE access_revision SET n=n+1 WHERE id=1; END;
CREATE TRIGGER members_revision_delete AFTER DELETE ON members BEGIN UPDATE access_revision SET n=n+1 WHERE id=1; END;
CREATE TRIGGER access_group_state_revision_insert AFTER INSERT ON access_group_state BEGIN UPDATE access_revision SET n=n+1 WHERE id=1; END;
CREATE TRIGGER access_group_state_revision_update AFTER UPDATE ON access_group_state BEGIN UPDATE access_revision SET n=n+1 WHERE id=1; END;
CREATE TRIGGER access_group_state_revision_delete AFTER DELETE ON access_group_state BEGIN UPDATE access_revision SET n=n+1 WHERE id=1; END;
CREATE TRIGGER access_group_members_revision_insert AFTER INSERT ON access_group_members BEGIN UPDATE access_revision SET n=n+1 WHERE id=1; END;
CREATE TRIGGER access_group_members_revision_update AFTER UPDATE ON access_group_members BEGIN UPDATE access_revision SET n=n+1 WHERE id=1; END;
CREATE TRIGGER access_group_members_revision_delete AFTER DELETE ON access_group_members BEGIN UPDATE access_revision SET n=n+1 WHERE id=1; END;
CREATE TRIGGER access_group_unsettled_revision_insert AFTER INSERT ON access_group_unsettled BEGIN UPDATE access_revision SET n=n+1 WHERE id=1; END;
CREATE TRIGGER access_group_unsettled_revision_update AFTER UPDATE ON access_group_unsettled BEGIN UPDATE access_revision SET n=n+1 WHERE id=1; END;
CREATE TRIGGER access_group_unsettled_revision_delete AFTER DELETE ON access_group_unsettled BEGIN UPDATE access_revision SET n=n+1 WHERE id=1; END;
CREATE TRIGGER access_group_dropped_revision_insert AFTER INSERT ON access_group_dropped BEGIN UPDATE access_revision SET n=n+1 WHERE id=1; END;
CREATE TRIGGER access_group_dropped_revision_update AFTER UPDATE ON access_group_dropped BEGIN UPDATE access_revision SET n=n+1 WHERE id=1; END;
CREATE TRIGGER access_group_dropped_revision_delete AFTER DELETE ON access_group_dropped BEGIN UPDATE access_revision SET n=n+1 WHERE id=1; END;
