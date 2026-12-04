import type { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialWorkforceSchema1796428800000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE departments (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT,
        code VARCHAR(32) COLLATE utf8mb4_0900_as_ci NOT NULL,
        name VARCHAR(150) NOT NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        UNIQUE KEY uq_departments_code (code)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
    `);

    await queryRunner.query(`
      CREATE TABLE employees (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT,
        employee_number VARCHAR(32) COLLATE utf8mb4_0900_as_ci NOT NULL,
        full_name VARCHAR(150) NOT NULL,
        email VARCHAR(254) COLLATE utf8mb4_0900_as_ci NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        department_id INT UNSIGNED NOT NULL,
        role ENUM('EMPLOYEE', 'HR_ADMIN') NOT NULL DEFAULT 'EMPLOYEE',
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        work_timezone ENUM('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura') NOT NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        UNIQUE KEY uq_employees_employee_number (employee_number),
        UNIQUE KEY uq_employees_email (email),
        KEY ix_employees_department_id (department_id),
        CONSTRAINT fk_employees_department FOREIGN KEY (department_id)
          REFERENCES departments (id) ON DELETE RESTRICT ON UPDATE RESTRICT
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
    `);

    await queryRunner.query(`
      CREATE TABLE sessions (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT,
        employee_id INT UNSIGNED NOT NULL,
        token_hash BINARY(32) NOT NULL,
        expires_at DATETIME(3) NOT NULL,
        revoked_at DATETIME(3) NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY (id),
        UNIQUE KEY uq_sessions_token_hash (token_hash),
        KEY ix_sessions_employee_id (employee_id),
        KEY ix_sessions_expires_at (expires_at),
        CONSTRAINT fk_sessions_employee FOREIGN KEY (employee_id)
          REFERENCES employees (id) ON DELETE CASCADE ON UPDATE RESTRICT
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE sessions');
    await queryRunner.query('DROP TABLE employees');
    await queryRunner.query('DROP TABLE departments');
  }
}
