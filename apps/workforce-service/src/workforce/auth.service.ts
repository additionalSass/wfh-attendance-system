import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, IsNull, MoreThan } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { Employee } from '../database/entities/employee.entity.js';
import { PasswordReset } from '../database/entities/password-reset.entity.js';
import { Session } from '../database/entities/session.entity.js';
import {
  hashPassword,
  newToken,
  tokenHash,
  tokenPattern,
  verifyPassword,
} from './credentials.js';
import { publicEmployee } from './employee-record.js';
import { ResetMailer } from './reset-mailer.js';

const sessionLifetimeMs = 8 * 60 * 60 * 1000;
const resetLifetimeMs = 30 * 60 * 1000;

export async function revokeEmployeeCredentials(
  manager: EntityManager,
  employeeId: number,
) {
  await manager.update(
    Session,
    { employeeId, revokedAt: IsNull() },
    { revokedAt: new Date() },
  );
  await manager.delete(PasswordReset, { employeeId });
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(ResetMailer) private readonly mailer: ResetMailer,
  ) {}

  private employeeWithPassword(manager: EntityManager) {
    return manager
      .createQueryBuilder(Employee, 'employee')
      .addSelect('employee.passwordHash');
  }

  async login(email: string, password: string) {
    const employee = await this.employeeWithPassword(this.db.manager)
      .where('employee.email = :email', { email })
      .getOne();
    const valid = await verifyPassword(password, employee?.passwordHash);
    if (!valid || !employee?.isActive)
      throw new UnauthorizedException('Invalid credentials');

    return this.db.transaction(async (manager) => {
      const current = await this.employeeWithPassword(manager)
        .where('employee.id = :id', { id: employee.id })
        .setLock('pessimistic_write')
        .getOne();
      if (
        !current?.isActive ||
        current.email !== employee.email ||
        current.passwordHash !== employee.passwordHash
      ) {
        throw new UnauthorizedException('Invalid credentials');
      }
      const token = newToken();
      const expiresAt = new Date(Date.now() + sessionLifetimeMs);
      await manager.insert(Session, {
        employeeId: current.id,
        tokenHash: tokenHash(token),
        expiresAt,
      });
      return { token, expiresAt, employee: publicEmployee(current) };
    });
  }

  async authenticate(token: string, manager = this.db.manager) {
    if (!tokenPattern.test(token)) throw new UnauthorizedException();
    const session = await manager.findOne(Session, {
      where: {
        tokenHash: tokenHash(token),
        revokedAt: IsNull(),
        expiresAt: MoreThan(new Date()),
        employee: { isActive: true },
      },
      relations: { employee: true },
    });
    if (!session) throw new UnauthorizedException();
    return session.employee;
  }

  async logout(token: string) {
    if (tokenPattern.test(token)) {
      await this.db.manager.update(
        Session,
        { tokenHash: tokenHash(token), revokedAt: IsNull() },
        { revokedAt: new Date() },
      );
    }
  }

  requestReset(email: string) {
    this.mailer.assertConfigured();
    // Delivery and account lookup run after acceptance, with the same response for every account.
    setImmediate(() => {
      void this.deliverReset(email).catch(() =>
        this.logger.warn('Password reset delivery failed'),
      );
    });
  }

  private async deliverReset(email: string) {
    const token = newToken();
    const digest = tokenHash(token);
    const recipient = await this.db.transaction(async (manager) => {
      const employee = await manager.findOne(Employee, {
        where: { email },
        lock: { mode: 'pessimistic_write' },
      });
      if (!employee?.isActive) return undefined;
      const reset = await manager.findOneBy(PasswordReset, {
        employeeId: employee.id,
      });
      if (reset && reset.expiresAt.getTime() > Date.now()) return undefined;
      await manager.upsert(
        PasswordReset,
        {
          employeeId: employee.id,
          tokenHash: digest,
          expiresAt: new Date(Date.now() + resetLifetimeMs),
        },
        ['employeeId'],
      );
      return { id: employee.id, email: employee.email };
    });
    if (!recipient) return;
    try {
      await this.mailer.send(recipient.email, token, randomUUID());
    } catch (error) {
      await this.db.manager.delete(PasswordReset, {
        employeeId: recipient.id,
        tokenHash: digest,
      });
      throw error;
    }
  }

  async resetPassword(token: string, password: string) {
    const invalid = () =>
      new BadRequestException('Invalid or expired reset token');
    if (!tokenPattern.test(token)) throw invalid();
    const digest = tokenHash(token);
    const reset = await this.db.manager.findOneBy(PasswordReset, {
      tokenHash: digest,
      expiresAt: MoreThan(new Date()),
    });
    if (!reset) throw invalid();
    const passwordHash = await hashPassword(password);

    await this.db.transaction(async (manager) => {
      const employee = await manager.findOne(Employee, {
        where: { id: reset.employeeId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!employee?.isActive) throw invalid();
      const consumed = await manager.delete(PasswordReset, {
        employeeId: employee.id,
        tokenHash: digest,
        expiresAt: MoreThan(new Date()),
      });
      if (consumed.affected !== 1) throw invalid();
      await manager.update(Employee, employee.id, { passwordHash });
      await revokeEmployeeCredentials(manager, employee.id);
    });
  }
}
