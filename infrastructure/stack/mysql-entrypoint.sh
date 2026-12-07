#!/bin/sh
# The host owns the source key. Give mysqld a private copy under its own UID.
set -eu
install -d -m 0700 -o mysql -g mysql /run/mysql-tls
for file in ca.pem mysql.pem mysql.key; do
  install -m 0600 -o mysql -g mysql "/certs/$file" "/run/mysql-tls/$file"
done
exec /usr/local/bin/docker-entrypoint.sh mysqld --ssl-ca=/run/mysql-tls/ca.pem \
  --ssl-cert=/run/mysql-tls/mysql.pem --ssl-key=/run/mysql-tls/mysql.key --require-secure-transport=ON "$@"
