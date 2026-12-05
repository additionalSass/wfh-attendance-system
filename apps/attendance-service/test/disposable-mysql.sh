#!/usr/bin/env bash
# npm run test:schema runs this from apps/attendance-service.
set -euo pipefail
ca_dir=$(mktemp -d)
container_id=''
cleanup() {
  if [[ -n "$container_id" ]]; then docker rm -f "$container_id" >/dev/null; fi
  rm -f "$ca_dir/ca.pem"
  rmdir "$ca_dir"
}
trap cleanup EXIT
export MYSQL_HOST=127.0.0.1 ATTENDANCE_DB_NAME=attendance_4b_test ATTENDANCE_DB_USER=attendance_4b_test
export MYSQL_DATABASE="$ATTENDANCE_DB_NAME" MYSQL_USER="$ATTENDANCE_DB_USER"
MYSQL_PASSWORD=$(openssl rand -hex 24)
MYSQL_ROOT_PASSWORD=$(openssl rand -hex 24)
export MYSQL_PASSWORD MYSQL_ROOT_PASSWORD
container_id=$(docker run -d --tmpfs /var/lib/mysql:rw \
  -p 127.0.0.1::3306 -e MYSQL_DATABASE -e MYSQL_USER -e MYSQL_PASSWORD -e MYSQL_ROOT_PASSWORD \
  mysql:8.4 --default-time-zone=+00:00 --require-secure-transport=ON \
  --innodb-buffer-pool-size=64M --performance-schema=OFF --max-connections=20)
unset MYSQL_ROOT_PASSWORD
export ATTENDANCE_DB_PASSWORD="$MYSQL_PASSWORD"
unset MYSQL_PASSWORD
MYSQL_PORT=$(docker port "$container_id" 3306/tcp | cut -d: -f2)
export MYSQL_PORT
# TCP is available only after image initialization. Verify the disposable CA for the readiness probe too.
probe() {
  docker exec "$container_id" sh -c '
    MYSQL_PWD="$MYSQL_PASSWORD" mysql -N -B --protocol=TCP -h127.0.0.1 \
      --ssl-mode=VERIFY_CA --ssl-ca=/var/lib/mysql/ca.pem -u"$MYSQL_USER" "$MYSQL_DATABASE" \
      -e "SELECT @@server_uuid"'
}
for ((attempt=0; attempt<90; attempt++)); do
  if ATTENDANCE_SCHEMA_TEST_SERVER=$(probe 2>/dev/null); then break; fi
  sleep 1
done
: "${ATTENDANCE_SCHEMA_TEST_SERVER:?Disposable TLS MySQL server did not become ready}"
docker exec "$container_id" cat /var/lib/mysql/ca.pem > "$ca_dir/ca.pem"
export ATTENDANCE_SCHEMA_TEST_SERVER ATTENDANCE_DB_CA_FILE="$ca_dir/ca.pem"
export TZ=America/Los_Angeles
npm run test:e2e -- --no-file-parallelism
npm run build
npm run migration:show
npm run migration:run
npm exec -- typeorm schema:log -d dist/database/data-source.js

# Verify the same grants an operator can apply after migration. The image's root
# account is used only inside this disposable container for provisioning.
admin_sql() {
  docker exec -i "$container_id" sh -c '
    MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql --user=root "$MYSQL_DATABASE"'
}
admin_sql < ../../infrastructure/mysql/attendance-writer.sql
runtime_password=$(openssl rand -hex 24)
admin_sql <<SQL
CREATE USER 'attendance_writer_test'@'%' IDENTIFIED BY '$runtime_password';
GRANT 'attendance_writer' TO 'attendance_writer_test'@'%';
SET DEFAULT ROLE 'attendance_writer' TO 'attendance_writer_test'@'%';
SQL
runtime_sql() {
  MYSQL_PWD="$runtime_password" docker exec -i -e MYSQL_PWD "$container_id" sh -c '
    exec mysql --protocol=TCP -h127.0.0.1 --ssl-mode=VERIFY_CA --ssl-ca=/var/lib/mysql/ca.pem \
      -uattendance_writer_test "$MYSQL_DATABASE"'
}
runtime_sql <<'SQL'
START TRANSACTION;
INSERT INTO shift_policy_versions VALUES (10,'NORMAL',1,'08:00','17:00',0,5);
INSERT INTO shift_assignments VALUES (10,1,10,'Asia/Jakarta','2024-01-01',NULL);
UPDATE shift_assignments SET effective_until='2024-03-01' WHERE id=10;
INSERT INTO attendance_sessions VALUES
  (10,10,1,10,'2024-02-29',1,'Asia/Jakarta',5,'2024-02-29 01:00','2024-02-29 10:00');
INSERT INTO attendance_events (session_id,event_type) VALUES (10,'CHECK_IN');
SET @event_id=LAST_INSERT_ID();
INSERT INTO photo_evidence (event_id,object_key,source,media_type,byte_size,width_px,height_px,expires_at)
  SELECT id,UUID_TO_BIN(UUID()),'MANUAL','image/jpeg',24,1,1,submitted_at + INTERVAL 30 DAY
  FROM attendance_events WHERE id=@event_id;
INSERT INTO evidence_reviews (event_id,reviewer_employee_id,decision,reason)
  VALUES (@event_id,2,'REJECTED','Synthetic decision');
INSERT INTO evidence_audit (event_id,actor_employee_id,action) VALUES (@event_id,2,'REVIEW_DECIDED');
UPDATE photo_evidence SET storage_state='PURGED' WHERE event_id=@event_id;
ROLLBACK;
SQL
# Check server privilege error codes, so a broken connection cannot pass.
denied() {
  local error
  if error=$(runtime_sql <<< "$1" 2>&1) || [[ ! "$error" =~ ERROR\ (1142|1143)\  ]]; then
    echo "Expected a MySQL privilege denial for $1" >&2
    return 1
  fi
}
denied 'UPDATE shift_policy_versions SET grace_minutes=0'
denied "UPDATE attendance_events SET event_type='CHECK_OUT'"
denied "INSERT INTO attendance_events (session_id,event_type,submitted_at) VALUES (1,'CHECK_IN',NOW())"
denied 'UPDATE attendance_sessions SET department_id=1'
denied "UPDATE evidence_reviews SET decision='APPROVED'"
denied 'UPDATE photo_evidence SET object_key=UUID_TO_BIN(UUID())'
denied 'DELETE FROM attendance_events'
denied 'DELETE FROM evidence_reviews'
denied 'DELETE FROM evidence_audit'
echo 'Attendance runtime grants passed the append-only and server-time checks.'
