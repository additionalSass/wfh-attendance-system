import { Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';

@Injectable()
export class RuntimeGrants implements OnModuleInit {
  constructor(@InjectDataSource() private readonly db: DataSource) {}
  async onModuleInit() {
    const tx = this.db.createQueryRunner();
    try {
      const [r] = await tx.query(
        'SELECT CURRENT_ROLE() activeRole,@@global.time_zone zone',
      );
      if (r.activeRole !== '`attendance_writer`@`%`' || r.zone !== '+00:00')
        throw new Error(
          'Attendance requires its default writer role and a UTC database',
        );
      // SHOW GRANTS includes effective role privileges. Check the login's direct grants alone.
      await tx.query('SET ROLE NONE');
      const grants = await tx.query('SHOW GRANTS FOR CURRENT_USER');
      const allowed = new Set([
        'GRANT USAGE ON *.* TO `attendance_runtime`@`%`',
        'GRANT `attendance_writer`@`%` TO `attendance_runtime`@`%`',
      ]);
      if (
        grants.some(
          (row: Record<string, string>) => !allowed.has(Object.values(row)[0]),
        )
      )
        throw new Error('Attendance requires a dedicated role-only login');
    } finally {
      try {
        await tx.query('SET ROLE DEFAULT');
      } finally {
        await tx.release();
      }
    }
  }
}
