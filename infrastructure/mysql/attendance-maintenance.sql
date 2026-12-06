-- Apply as operator with the Attendance database selected; no Workforce grants.
CREATE ROLE IF NOT EXISTS 'attendance_retention';
GRANT SELECT, DELETE ON attendance_receipts TO 'attendance_retention';
GRANT SELECT, DELETE ON evidence_audit TO 'attendance_retention';
GRANT SELECT, DELETE ON evidence_reviews TO 'attendance_retention';
GRANT SELECT, DELETE, UPDATE(storage_state) ON photo_evidence TO 'attendance_retention';
GRANT SELECT, DELETE ON attendance_events TO 'attendance_retention';
GRANT SELECT, DELETE ON attendance_sessions TO 'attendance_retention';
