-- Run as a database operator with the migrated Attendance database selected.
-- Grant this role to a dedicated runtime login that has no broader privileges.
CREATE ROLE IF NOT EXISTS 'attendance_writer';

GRANT SELECT, INSERT ON shift_policy_versions TO 'attendance_writer';
GRANT SELECT, INSERT, UPDATE (effective_until) ON shift_assignments TO 'attendance_writer';
GRANT SELECT, INSERT, DELETE, UPDATE (effective_until) ON shift_assignment_timezones TO 'attendance_writer';
GRANT SELECT, INSERT ON attendance_sessions TO 'attendance_writer';
GRANT SELECT, INSERT (id, session_id, event_type, location_status, location_source, latitude, longitude, accuracy_meters,
  location_captured_at, location_address, geocode_status, geocode_provider) ON attendance_events TO 'attendance_writer';
GRANT SELECT, INSERT, UPDATE (validation_state, storage_state, envelope_version, key_id)
  ON photo_evidence TO 'attendance_writer';
GRANT SELECT, INSERT (event_id, reviewer_employee_id, decision, reason)
  ON evidence_reviews TO 'attendance_writer';
GRANT SELECT, INSERT ON attendance_receipts TO 'attendance_writer';
GRANT SELECT, INSERT (id, event_id, actor_employee_id, action) ON evidence_audit TO 'attendance_writer';
