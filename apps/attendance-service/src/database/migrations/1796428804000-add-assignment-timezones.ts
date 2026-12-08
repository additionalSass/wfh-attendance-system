import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAssignmentTimezones1796428804000 implements MigrationInterface {
  async up(db: QueryRunner): Promise<void> {
    await db.query(`CREATE TABLE shift_assignment_timezones (
      id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      assignment_id INT UNSIGNED NOT NULL,
      work_timezone ENUM('Asia/Jakarta','Asia/Makassar','Asia/Jayapura') NOT NULL,
      effective_from DATE NOT NULL,
      effective_until DATE NULL,
      UNIQUE KEY uq_assignment_timezone_start (assignment_id,effective_from),
      CONSTRAINT fk_assignment_timezone FOREIGN KEY (assignment_id)
        REFERENCES shift_assignments(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
      CONSTRAINT ck_assignment_timezone_range CHECK (effective_until IS NULL OR effective_until>effective_from)
    ) ENGINE=InnoDB`);
  }

  async down(db: QueryRunner): Promise<void> {
    await db.query('DROP TABLE shift_assignment_timezones');
  }
}
