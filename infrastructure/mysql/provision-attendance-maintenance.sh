#!/usr/bin/env bash
# Run from the repo root against the local Compose database after migration.
set -euo pipefail
node --env-file=.env --input-type=module <<'JS' | docker compose exec -T mysql sh -c \
  'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -u root attendance_db'
import {readFileSync} from 'node:fs';
const password=process.env.ATTENDANCE_MAINTENANCE_PASSWORD;
if(!/^[0-9a-f]{48}$/u.test(password??'')) throw new Error('Set a separate 48-hex ATTENDANCE_MAINTENANCE_PASSWORD');
process.stdout.write(readFileSync('infrastructure/mysql/attendance-maintenance.sql'));
console.log(`CREATE USER IF NOT EXISTS 'attendance_maintenance'@'%' IDENTIFIED BY '${password}' REQUIRE SSL;
GRANT 'attendance_retention' TO 'attendance_maintenance'@'%';
SET DEFAULT ROLE 'attendance_retention' TO 'attendance_maintenance'@'%';`);
JS

