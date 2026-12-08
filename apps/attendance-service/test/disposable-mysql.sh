#!/usr/bin/env bash
# npm run test:schema runs this from apps/attendance-service.
set -euo pipefail
# Finish the load/retention suite and release its MySQL before starting Chromium.
# The browser fixtures exercise pagination against their own known directory.
if [[ ${1:-} == phase7 && ${PHASE7_BROWSER_ONLY:-} != 1 ]]; then
  bash "$0" phase6
fi
ca_dir=$(mktemp -d)
container_id=''
cleanup() {
  if [[ -n "$container_id" ]]; then docker rm -f "$container_id" >/dev/null; fi
  rm -rf -- "$ca_dir"
}
trap cleanup EXIT
export MYSQL_HOST=localhost MYSQL_VERIFY_IDENTITY=true ATTENDANCE_DB_NAME=attendance_4b_test ATTENDANCE_DB_USER=attendance_4b_test
export MYSQL_DATABASE="$ATTENDANCE_DB_NAME" MYSQL_USER="$ATTENDANCE_DB_USER"
MYSQL_PASSWORD=$(openssl rand -hex 24)
MYSQL_ROOT_PASSWORD=$(openssl rand -hex 24)
export MYSQL_PASSWORD MYSQL_ROOT_PASSWORD
bash ../../infrastructure/tls/create-local-certs.sh "$ca_dir/service"
# Cover the image's VOLUME with an empty tmpfs. Store test data on the
# container's writable disk layer, which goes away with this container.
container_id=$(docker run -d --tmpfs /var/lib/mysql:rw \
  -p 127.0.0.1::3306 -e MYSQL_DATABASE -e MYSQL_USER -e MYSQL_PASSWORD -e MYSQL_ROOT_PASSWORD \
  -v "$ca_dir/service/ca.pem:/certs/ca.pem:ro" -v "$ca_dir/service/mysql.pem:/certs/mysql.pem:ro" \
  -v "$ca_dir/service/mysql.key:/certs/mysql.key:ro" \
  -v "$PWD/../../infrastructure/stack/mysql-entrypoint.sh:/mysql-entrypoint.sh:ro" --entrypoint sh \
  mysql:8.4 /mysql-entrypoint.sh --datadir=/var/lib/wfh-test-data --default-time-zone=+00:00 --require-secure-transport=ON \
  --innodb-buffer-pool-size=64M --performance-schema=OFF --max-connections=45 --skip-log-bin)
unset MYSQL_ROOT_PASSWORD
export ATTENDANCE_DB_PASSWORD="$MYSQL_PASSWORD"
unset MYSQL_PASSWORD
MYSQL_PORT=$(docker port "$container_id" 3306/tcp | cut -d: -f2)
export MYSQL_PORT
# TCP is available only after image initialization. Verify the disposable CA for the readiness probe too.
probe() {
  docker exec "$container_id" sh -c '
    MYSQL_PWD="$MYSQL_PASSWORD" mysql -N -B --protocol=TCP -h127.0.0.1 \
      --ssl-mode=VERIFY_CA --ssl-ca=/run/mysql-tls/ca.pem -u"$MYSQL_USER" "$MYSQL_DATABASE" \
      -e "SELECT @@server_uuid"'
}
for ((attempt=0; attempt<90; attempt++)); do
  if ATTENDANCE_SCHEMA_TEST_SERVER=$(probe 2>/dev/null); then break; fi
  sleep 1
done
: "${ATTENDANCE_SCHEMA_TEST_SERVER:?Disposable TLS MySQL server did not become ready}"
docker exec "$container_id" cat /run/mysql-tls/ca.pem > "$ca_dir/ca.pem"
export ATTENDANCE_SCHEMA_TEST_SERVER ATTENDANCE_DB_CA_FILE="$ca_dir/ca.pem"
export TZ=America/Los_Angeles
# Never send synthetic employee locations to a configured real provider.
export ATTENDANCE_GEOCODER_URL='' ATTENDANCE_IP_GEOCODER_URL=''
npm run test:e2e -- attendance-schema --no-file-parallelism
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
CREATE USER 'attendance_runtime'@'%' IDENTIFIED BY '$runtime_password' REQUIRE SSL;
GRANT 'attendance_writer' TO 'attendance_runtime'@'%';
SET DEFAULT ROLE 'attendance_writer' TO 'attendance_runtime'@'%';
SQL
runtime_sql() {
  MYSQL_PWD="$runtime_password" docker exec -i -e MYSQL_PWD "$container_id" sh -c '
    exec mysql --protocol=TCP -h127.0.0.1 --ssl-mode=VERIFY_CA --ssl-ca=/run/mysql-tls/ca.pem \
      -uattendance_runtime "$MYSQL_DATABASE"'
}
runtime_sql <<'SQL'
START TRANSACTION;
INSERT INTO shift_policy_versions VALUES (10,'NORMAL',1,'08:00','17:00',0,5);
INSERT INTO shift_assignments VALUES (10,1,10,'Asia/Jakarta','2024-01-01',NULL);
UPDATE shift_assignments SET effective_until='2024-03-01' WHERE id=10;
INSERT INTO shift_assignment_timezones VALUES (10,10,'Asia/Makassar','2024-02-01','2024-03-01');
UPDATE shift_assignment_timezones SET effective_until='2024-02-15' WHERE id=10;
DELETE FROM shift_assignment_timezones WHERE id=10;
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
denied "UPDATE shift_assignment_timezones SET work_timezone='Asia/Jayapura'"
denied "UPDATE attendance_events SET event_type='CHECK_OUT'"
denied "INSERT INTO attendance_events (session_id,event_type,submitted_at) VALUES (1,'CHECK_IN',NOW())"
denied 'UPDATE attendance_sessions SET department_id=1'
denied "UPDATE evidence_reviews SET decision='APPROVED'"
denied 'UPDATE photo_evidence SET object_key=UUID_TO_BIN(UUID())'
denied 'UPDATE attendance_events SET latitude=1'
denied "UPDATE attendance_events SET location_address='replacement'"
denied 'DELETE FROM attendance_events'
denied 'DELETE FROM evidence_reviews'
denied 'DELETE FROM evidence_audit'
echo 'Attendance runtime grants passed the append-only and server-time checks.'


export ATTENDANCE_RUNTIME_PASSWORD="$runtime_password"
export ATTENDANCE_TLS_CA="$ca_dir/service/ca.pem" ATTENDANCE_TLS_CERT="$ca_dir/service/attendance.pem"
export GATEWAY_TLS_CERT="$ca_dir/service/gateway.pem" ATTENDANCE_TLS_KEY="$ca_dir/service/attendance.key"
export GATEWAY_TLS_KEY="$ca_dir/service/gateway.key"
export EVIDENCE_KEY_MANIFEST="$ca_dir/keys/keys.json" EVIDENCE_ACTIVE_KEY_ID=test-key
export EVIDENCE_STORAGE_DIR="$ca_dir/evidence" EVIDENCE_MODEL_FILE="$PWD/models/ultraface-rfb-320.onnx"
npm run evidence:keygen -- "$ca_dir/keys" test-key
npm run test:e2e -- test/app.e2e-spec.ts --no-file-parallelism
if [[ ${1:-} != phase5 && ${1:-} != phase6 && ${1:-} != phase7 ]]; then exit 0; fi

export PHASE5_TEST_SERVER="$ATTENDANCE_SCHEMA_TEST_SERVER"
export WORKFORCE_DB_NAME=workforce_5_test WORKFORCE_DB_USER=workforce_5_test
WORKFORCE_DB_PASSWORD=$(openssl rand -hex 24)
export WORKFORCE_DB_PASSWORD WORKFORCE_DB_CA_FILE="$ca_dir/ca.pem"
admin_sql <<SQL
CREATE DATABASE workforce_5_test;
CREATE USER 'workforce_5_test'@'%' IDENTIFIED BY '$WORKFORCE_DB_PASSWORD' REQUIRE SSL;
GRANT ALL ON workforce_5_test.* TO 'workforce_5_test'@'%';
SQL
npm run build -w api-gateway
npm run build -w workforce-service
npm run migration:run -w workforce-service
# The fresh Workforce schema has no HR accounts. Use the same CLI an operator runs.
department_id=$(docker exec -i "$container_id" sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot -N workforce_5_test' <<'SQL'
INSERT INTO departments(code,name) VALUES ('BOOTSTRAP','Initial HR fixture');
SELECT LAST_INSERT_ID();
SQL
)
bootstrap=(npm run admin:provision -w workforce-service -- --employee-number BOOTSTRAP-HR
  --full-name "Bootstrap Administrator" --email bootstrap@example.test --department "$department_id" --timezone Asia/Jakarta)
"${bootstrap[@]}"
if result=$("${bootstrap[@]}" 2>&1) || [[ $result != *'An HR admin already exists'* ]]; then
  echo 'Expected first-admin provisioning to refuse the second request' >&2
  exit 1
fi
admin_sql <<'SQL'
DELETE FROM workforce_5_test.employees WHERE employee_number='BOOTSTRAP-HR';
DELETE FROM workforce_5_test.departments WHERE code='BOOTSTRAP';
SQL
denied 'SELECT * FROM workforce_5_test.employees'
# Frontend iteration may reuse already-passed backend regression coverage.
# This remains a freshly-created, guarded disposable database, never retained data.
if [[ ${1:-} == phase7 ]]; then
  npm run build -w web
  node ../web/e2e/run-disposable.mjs
  exit 0
fi
node test/phase5-startup.mjs
WORKFORCE_PHASE4_E2E=1 npm run test:e2e -w workforce-service -- --no-file-parallelism
# A CA-signed client with the right EKU and a different leaf exercises the gateway pin.
openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -subj /CN=other-service \
  -keyout "$ca_dir/other.key" -out "$ca_dir/other.csr" 2>/dev/null
openssl x509 -req -in "$ca_dir/other.csr" -CA "$ca_dir/service/ca.pem" -CAkey "$ca_dir/service/ca.key" \
  -CAcreateserial -out "$ca_dir/other.pem" -days 1 -extfile <(echo 'extendedKeyUsage=clientAuth') 2>/dev/null
export OTHER_TEST_CERT="$ca_dir/other.pem" OTHER_TEST_KEY="$ca_dir/other.key"
export PHASE5_METRICS_FILE="$ca_dir/performance.jsonl"
npm run test:e2e -- phase5 --no-file-parallelism --reporter=verbose
cat "$PHASE5_METRICS_FILE"
if [[ ${1:-} == phase6 ]]; then
  admin_sql < ../../infrastructure/mysql/attendance-maintenance.sql
  ATTENDANCE_MAINTENANCE_PASSWORD=$(openssl rand -hex 24)
  export ATTENDANCE_MAINTENANCE_PASSWORD
  admin_sql <<SQL
CREATE USER 'attendance_maintenance'@'%' IDENTIFIED BY '$ATTENDANCE_MAINTENANCE_PASSWORD' REQUIRE SSL;
GRANT 'attendance_retention' TO 'attendance_maintenance'@'%';
SET DEFAULT ROLE 'attendance_retention' TO 'attendance_maintenance'@'%';
SQL
  npm run evidence:maintain -- --batch=10
  npm run test:e2e -- phase6 --no-file-parallelism --reporter=verbose
fi
