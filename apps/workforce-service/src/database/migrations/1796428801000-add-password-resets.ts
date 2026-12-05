import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPasswordResets1796428801000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE password_resets (
        employee_id INT UNSIGNED NOT NULL,
        token_hash BINARY(32) NOT NULL,
        expires_at DATETIME(3) NOT NULL,
        PRIMARY KEY (employee_id),
        UNIQUE KEY uq_password_resets_token_hash (token_hash),
        CONSTRAINT fk_password_resets_employee FOREIGN KEY (employee_id)
          REFERENCES employees (id) ON DELETE CASCADE ON UPDATE RESTRICT
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE password_resets');
  }
}
