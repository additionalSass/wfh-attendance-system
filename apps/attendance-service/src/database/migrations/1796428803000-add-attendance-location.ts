import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAttendanceLocation1796428803000 implements MigrationInterface {
  async up(db: QueryRunner): Promise<void> {
    await db.query(`ALTER TABLE attendance_events
      ADD location_status ENUM('CAPTURED','PERMISSION_DENIED','POSITION_UNAVAILABLE','TIMEOUT','UNSUPPORTED','NOT_PROVIDED') NOT NULL DEFAULT 'NOT_PROVIDED',
      ADD location_source ENUM('BROWSER','IP','NONE') NOT NULL DEFAULT 'NONE',
      ADD latitude DECIMAL(9,6) NULL,
      ADD longitude DECIMAL(10,6) NULL,
      ADD accuracy_meters DECIMAL(12,3) NULL,
      ADD location_captured_at DATETIME(3) NULL,
      ADD location_address VARCHAR(500) NULL,
      ADD geocode_status ENUM('NOT_REQUESTED','RESOLVED','UNAVAILABLE') NOT NULL DEFAULT 'NOT_REQUESTED',
      ADD geocode_provider VARCHAR(128) NULL,
      ADD CONSTRAINT ck_event_location CHECK (
        (location_status='CAPTURED' AND location_source='BROWSER' AND latitude IS NOT NULL AND longitude IS NOT NULL
          AND latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180
          AND accuracy_meters IS NOT NULL AND accuracy_meters>=0 AND location_captured_at IS NOT NULL
          AND geocode_status IN ('RESOLVED','UNAVAILABLE')) OR
        (location_status<>'CAPTURED' AND latitude IS NULL AND longitude IS NULL AND accuracy_meters IS NULL
          AND location_captured_at IS NULL AND (
            (location_source='NONE' AND geocode_status='NOT_REQUESTED') OR
            (location_source='IP' AND location_status<>'NOT_PROVIDED' AND geocode_status IN ('RESOLVED','UNAVAILABLE'))))),
      ADD CONSTRAINT ck_event_address CHECK (
        (geocode_status='RESOLVED' AND location_address IS NOT NULL AND CHAR_LENGTH(TRIM(location_address))>0
          AND geocode_provider IS NOT NULL AND CHAR_LENGTH(TRIM(geocode_provider))>0) OR
        (geocode_status<>'RESOLVED' AND location_address IS NULL)),
      ADD CONSTRAINT ck_event_geocode_provider CHECK (
        (geocode_status='NOT_REQUESTED' AND geocode_provider IS NULL) OR geocode_status<>'NOT_REQUESTED')`);
  }
  // Removes location metadata only; use exclusively for verified disposable rollback tests.
  async down(db: QueryRunner): Promise<void> {
    await db.query(`ALTER TABLE attendance_events DROP CHECK ck_event_location, DROP CHECK ck_event_address,
      DROP CHECK ck_event_geocode_provider, DROP COLUMN location_status, DROP COLUMN location_source, DROP COLUMN latitude, DROP COLUMN longitude,
      DROP COLUMN accuracy_meters, DROP COLUMN location_captured_at, DROP COLUMN location_address,
      DROP COLUMN geocode_status, DROP COLUMN geocode_provider`);
  }
}
