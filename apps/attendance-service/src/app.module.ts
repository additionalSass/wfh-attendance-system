import { readFileSync } from 'node:fs';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '../../.env',
    }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'mysql',
        host: config.getOrThrow<string>('MYSQL_HOST'),
        port: Number(config.getOrThrow('MYSQL_PORT')),
        username: config.getOrThrow<string>('ATTENDANCE_DB_USER',),
        password: config.getOrThrow<string>('ATTENDANCE_DB_PASSWORD',),
        database: config.getOrThrow<string>(
          'ATTENDANCE_DB_NAME',
        ),
        timezone: 'Z',
        autoLoadEntities: true,
        synchronize: false,
        logging: false,
        retryAttempts: 3,
        retryDelay: 2000,
        extra: {
          connectionLimit: 5,
          ssl: {
            ca: readFileSync('../../secrets/mysql-ca.pem', 'utf8'),
            rejectUnauthorized: true,
            verifyIdentity: false,
          },
        },
      }),
    }),
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
