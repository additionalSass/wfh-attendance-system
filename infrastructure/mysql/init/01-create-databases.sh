#!/bin/bash
set -euo pipefail

# Only accept generated hexadecimal passwords.
for password in "$WORKFORCE_DB_PASSWORD" "$ATTENDANCE_DB_PASSWORD"; do
  if [[ ! "$password" =~ ^[a-f0-9]{48}$ ]]; then
    echo "Invalid application database password format."
    exit 1
  fi
done

MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql \
  --protocol=socket \
  --user=root <<SQL

CREATE DATABASE IF NOT EXISTS workforce_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_0900_ai_ci;

CREATE DATABASE IF NOT EXISTS attendance_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_0900_ai_ci;

CREATE USER IF NOT EXISTS 'workforce_app'@'%'
  IDENTIFIED BY '${WORKFORCE_DB_PASSWORD}';

CREATE USER IF NOT EXISTS 'attendance_app'@'%'
  IDENTIFIED BY '${ATTENDANCE_DB_PASSWORD}';

GRANT ALL PRIVILEGES ON workforce_db.*
  TO 'workforce_app'@'%';

GRANT ALL PRIVILEGES ON attendance_db.*
  TO 'attendance_app'@'%';

SQL

echo "Application databases initialized successfully."