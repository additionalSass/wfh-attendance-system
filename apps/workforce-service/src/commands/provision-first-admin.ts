import { parseArgs } from 'node:util';
import { BadRequestException, ConflictException } from '@nestjs/common';
import dataSource from '../database/data-source.js';
import { Employee } from '../database/entities/employee.entity.js';
import {
  employeeWriteError,
  insertEmployee,
} from '../workforce/employee-record.js';
import { newEmployee } from '../workforce/input.js';

async function provision() {
  const { values } = parseArgs({
    options: {
      'employee-number': { type: 'string' },
      'full-name': { type: 'string' },
      email: { type: 'string' },
      department: { type: 'string' },
      timezone: { type: 'string' },
    },
  });
  const input = newEmployee({
    employeeNumber: values['employee-number'],
    fullName: values['full-name'],
    email: values.email,
    departmentId: Number(values.department),
    workTimezone: values.timezone,
    role: 'HR_ADMIN',
  });

  await dataSource.initialize();
  const runner = dataSource.createQueryRunner();
  try {
    // Use one MySQL connection for the advisory lock and transaction.
    const lockName = 'workforce:provision-first-admin';
    const [{ acquired }] = (await runner.query(
      'SELECT GET_LOCK(?, 5) AS acquired',
      [lockName],
    )) as { acquired: number | string | null }[];
    if (Number(acquired) !== 1)
      throw new ConflictException(
        'Could not acquire the first-admin provisioning lock',
      );
    try {
      await runner.startTransaction();
      if (await runner.manager.existsBy(Employee, { role: 'HR_ADMIN' })) {
        throw new ConflictException('An HR admin already exists');
      }
      await insertEmployee(runner.manager, input);
      await runner.commitTransaction();
    } catch (error) {
      employeeWriteError(error);
    } finally {
      try {
        if (runner.isTransactionActive) await runner.rollbackTransaction();
      } finally {
        await runner.query('SELECT RELEASE_LOCK(?)', [lockName]);
      }
    }
  } finally {
    try {
      await runner.release();
    } finally {
      await dataSource.destroy();
    }
  }
  console.log(
    'First HR admin created. The mailbox owner must request a password setup email.',
  );
}

try {
  await provision();
} catch (error) {
  const message =
    error instanceof BadRequestException || error instanceof ConflictException
      ? error.message
      : 'Check the database connection, migrations, and command arguments';
  console.error(`Provisioning failed. ${message}.`);
  process.exitCode = 1;
}
