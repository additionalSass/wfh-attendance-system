import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AttendanceFoundation1796428802000 implements MigrationInterface {
  async up(db: QueryRunner): Promise<void> {
    const engine =
      'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci';
    const zone = "ENUM('Asia/Jakarta','Asia/Makassar','Asia/Jayapura')";
    await db.query(`
      CREATE TABLE shift_policy_versions (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        code VARCHAR(32) NOT NULL,
        version SMALLINT UNSIGNED NOT NULL,
        local_start TIME NOT NULL,
        local_end TIME NOT NULL,
        end_day_offset TINYINT UNSIGNED NOT NULL,
        grace_minutes SMALLINT UNSIGNED NOT NULL,
        UNIQUE KEY uq_policy_version (code, version),
        CONSTRAINT ck_policy_identity CHECK (CHAR_LENGTH(TRIM(code)) > 0 AND version > 0),
        CONSTRAINT ck_policy_clock CHECK (
          local_start BETWEEN '00:00:00' AND '23:59:59' AND local_end BETWEEN '00:00:00' AND '23:59:59'),
        CONSTRAINT ck_policy_duration CHECK (
          (end_day_offset = 0 AND local_end > local_start) OR
          (end_day_offset = 1 AND local_end <= local_start))
      ) ${engine}`);
    await db.query(`
      CREATE TABLE shift_assignments (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        employee_id INT UNSIGNED NOT NULL,
        policy_version_id INT UNSIGNED NOT NULL,
        work_timezone ${zone} NOT NULL,
        effective_from DATE NOT NULL,
        effective_until DATE NULL,
        UNIQUE KEY uq_assignment_start (employee_id, effective_from),
        UNIQUE KEY uq_assignment_context (id, employee_id, policy_version_id),
        KEY ix_assignment_policy (policy_version_id),
        CONSTRAINT fk_assignment_policy FOREIGN KEY (policy_version_id)
          REFERENCES shift_policy_versions(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        CONSTRAINT ck_assignment_dates CHECK (effective_until IS NULL OR effective_until > effective_from)
      ) ${engine}`);
    await db.query(`
      CREATE TABLE attendance_sessions (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        assignment_id INT UNSIGNED NOT NULL,
        employee_id INT UNSIGNED NOT NULL,
        policy_version_id INT UNSIGNED NOT NULL,
        work_date DATE NOT NULL,
        department_id INT UNSIGNED NOT NULL,
        work_timezone ${zone} NOT NULL,
        grace_minutes SMALLINT UNSIGNED NOT NULL,
        planned_start_utc DATETIME(6) NOT NULL,
        planned_end_utc DATETIME(6) NOT NULL,
        UNIQUE KEY uq_session_work_date (employee_id, work_date),
        KEY ix_session_work_date (work_date),
        KEY ix_session_department_date (department_id, work_date),
        KEY ix_session_assignment (assignment_id, employee_id, policy_version_id),
        CONSTRAINT fk_session_assignment FOREIGN KEY (assignment_id, employee_id, policy_version_id)
          REFERENCES shift_assignments(id, employee_id, policy_version_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        CONSTRAINT ck_session_duration CHECK (
          TIMESTAMPDIFF(MICROSECOND, planned_start_utc, planned_end_utc) BETWEEN 1 AND 86400000000)
      ) ${engine}`);
    await db.query(`
      CREATE TABLE attendance_events (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        session_id INT UNSIGNED NOT NULL,
        event_type ENUM('CHECK_IN','CHECK_OUT') NOT NULL,
        submitted_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        UNIQUE KEY uq_event_type (session_id, event_type),
        CONSTRAINT fk_event_session FOREIGN KEY (session_id)
          REFERENCES attendance_sessions(id) ON DELETE RESTRICT ON UPDATE RESTRICT
      ) ${engine}`);
    await db.query(`
      CREATE TABLE photo_evidence (
        event_id INT UNSIGNED NOT NULL PRIMARY KEY,
        object_key VARBINARY(16) NOT NULL,
        source ENUM('CAMERA','MANUAL') NOT NULL,
        media_type ENUM('image/jpeg','image/png') NOT NULL,
        byte_size INT UNSIGNED NOT NULL,
        width_px INT UNSIGNED NOT NULL,
        height_px INT UNSIGNED NOT NULL,
        validation_state ENUM('PENDING','PASSED','FAILED') NOT NULL DEFAULT 'PENDING',
        storage_state ENUM('STAGED','STORED','PURGED') NOT NULL DEFAULT 'STAGED',
        expires_at DATETIME(6) NOT NULL,
        envelope_version SMALLINT UNSIGNED NULL,
        key_id VARCHAR(128) NULL,
        UNIQUE KEY uq_photo_object (object_key),
        KEY ix_photo_source (source, event_id),
        KEY ix_photo_expiry (storage_state, expires_at),
        CONSTRAINT fk_photo_event FOREIGN KEY (event_id)
          REFERENCES attendance_events(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        CONSTRAINT ck_photo_key CHECK (OCTET_LENGTH(object_key) = 16),
        CONSTRAINT ck_photo_dimensions CHECK (byte_size > 0 AND width_px > 0 AND height_px > 0),
        CONSTRAINT ck_photo_envelope CHECK (
          (envelope_version IS NULL AND key_id IS NULL) OR
          (envelope_version IS NOT NULL AND envelope_version > 0 AND key_id IS NOT NULL AND CHAR_LENGTH(TRIM(key_id)) > 0)),
        CONSTRAINT ck_photo_stored CHECK (
          storage_state <> 'STORED' OR (validation_state = 'PASSED' AND envelope_version IS NOT NULL))
      ) ${engine}`);
    await db.query(`
      CREATE TABLE evidence_reviews (
        event_id INT UNSIGNED NOT NULL PRIMARY KEY,
        reviewer_employee_id INT UNSIGNED NOT NULL,
        decision ENUM('APPROVED','REJECTED') NOT NULL,
        decided_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        reason VARCHAR(500) NOT NULL,
        CONSTRAINT fk_review_photo FOREIGN KEY (event_id)
          REFERENCES photo_evidence(event_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        CONSTRAINT ck_review_reason CHECK (CHAR_LENGTH(TRIM(reason)) > 0)
      ) ${engine}`);
    await db.query(`
      CREATE TABLE attendance_receipts (
        actor_employee_id INT UNSIGNED NOT NULL,
        operation ENUM('CHECK_IN','CHECK_OUT','REVIEW') NOT NULL,
        request_key VARBINARY(128) NOT NULL,
        payload_fingerprint VARBINARY(32) NOT NULL,
        result_event_id INT UNSIGNED NOT NULL,
        expires_at DATETIME(6) NOT NULL,
        PRIMARY KEY (actor_employee_id, operation, request_key),
        KEY ix_receipt_result (result_event_id),
        KEY ix_receipt_expiry (expires_at),
        CONSTRAINT fk_receipt_event FOREIGN KEY (result_event_id)
          REFERENCES attendance_events(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        CONSTRAINT ck_receipt_input CHECK (
          OCTET_LENGTH(request_key) > 0 AND OCTET_LENGTH(payload_fingerprint) = 32)
      ) ${engine}`);
    await db.query(`
      CREATE TABLE evidence_audit (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        event_id INT UNSIGNED NOT NULL,
        actor_employee_id INT UNSIGNED NOT NULL,
        action ENUM('REVIEW_DECIDED','PHOTO_ACCESSED') NOT NULL,
        recorded_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        KEY ix_audit_photo_time (event_id, recorded_at),
        CONSTRAINT fk_audit_photo FOREIGN KEY (event_id)
          REFERENCES photo_evidence(event_id) ON DELETE RESTRICT ON UPDATE RESTRICT
      ) ${engine}`);
  }

  // Destructive. Exercise only on the empty, dedicated test instance.
  async down(db: QueryRunner): Promise<void> {
    for (const table of [
      'evidence_audit',
      'attendance_receipts',
      'evidence_reviews',
      'photo_evidence',
      'attendance_events',
      'attendance_sessions',
      'shift_assignments',
      'shift_policy_versions',
    ]) {
      await db.query(`DROP TABLE ${table}`);
    }
  }
}
