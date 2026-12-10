#!/usr/bin/env bash
# Tests only: serves a dev/serve.sh test site through nginx + PHP-FPM, the
# production layout (public_html/server/nginx-ticketroom.conf), instead of
# PHP's single-process built-in server, so concurrency can be measured.
#
#   dev/capacity/stack.sh start <dir> <port> [fpm workers, default 24]
#   dev/capacity/stack.sh stop  <dir>
#
# TR_RATE (default 20r/s, burst 60) and TR_CONN (default 60 open connections)
# are the per-address limits; raise them to time the pages without the limiter.
#
# It stops the dir's built-in server first and listens on the same port, so
# the site's base address and the sign-in cookies stay the same. Per visitor
# addresses come from X-Forwarded-For, trusted from 127.0.0.1 only, so the
# per-address limits apply as they would behind the real proxy.
set -euo pipefail
CMD="$1"; DIR="$(cd "$2" && pwd)"
if [ "$CMD" = "stop" ]; then
  [ -f "$DIR/nginx.pid" ] && kill "$(cat "$DIR/nginx.pid")" 2>/dev/null || true
  [ -f "$DIR/fpm.pid" ] && kill "$(cat "$DIR/fpm.pid")" 2>/dev/null || true
  exit 0
fi
PORT="$3"; WORKERS="${4:-24}"; RATE="${TR_RATE:-20r/s}"; CONN="${TR_CONN:-60}"
[ -f "$DIR/seed.json" ] || { echo "not a dev/serve.sh test site: $DIR" >&2; exit 2; }
[ -f "$DIR/php.pid" ] && { kill "$(cat "$DIR/php.pid")" 2>/dev/null || true; rm -f "$DIR/php.pid"; sleep 1; }
mkdir -p "$DIR/nginx-tmp"
cat > "$DIR/fpm.conf" <<CONF
[global]
pid = $DIR/fpm.pid
error_log = $DIR/fpm.log
daemonize = yes
[tr]
user = root
group = root
listen = $DIR/fpm.sock
listen.mode = 0666
listen.backlog = 4096
pm = static
pm.max_children = $WORKERS
catch_workers_output = yes
php_admin_value[memory_limit] = 256M
php_admin_value[opcache.enable] = 1
php_admin_value[opcache.validate_timestamps] = 0
CONF
cat > "$DIR/nginx.conf" <<CONF
user root;
worker_processes 4;
pid $DIR/nginx.pid;
error_log $DIR/nginx-error.log warn;
events { worker_connections 8192; }
http {
  access_log off;
  client_body_temp_path $DIR/nginx-tmp/body; proxy_temp_path $DIR/nginx-tmp/proxy; fastcgi_temp_path $DIR/nginx-tmp/fcgi;
  uwsgi_temp_path $DIR/nginx-tmp/uwsgi; scgi_temp_path $DIR/nginx-tmp/scgi;
  include /etc/nginx/mime.types;
  set_real_ip_from 127.0.0.1; real_ip_header X-Forwarded-For;
  limit_req_zone \$binary_remote_addr zone=tr_api:20m rate=$RATE;
  limit_conn_zone \$binary_remote_addr zone=tr_conn:20m;
  server {
    listen 127.0.0.1:$PORT;
    root $DIR/public_html;
    limit_conn tr_conn $CONN;
    location ^~ /api/ {
      limit_req zone=tr_api burst=60 nodelay;
      include /etc/nginx/fastcgi_params;
      fastcgi_param SCRIPT_FILENAME \$document_root/api/index.php;
      fastcgi_param SCRIPT_NAME /api/index.php;
      fastcgi_param HTTPS on;
      fastcgi_pass unix:$DIR/fpm.sock;
      fastcgi_read_timeout 60s;
    }
  }
}
CONF
php-fpm8.3 -R -y "$DIR/fpm.conf"
nginx -c "$DIR/nginx.conf"
sleep 1
echo "nginx + php-fpm ($WORKERS workers) on http://localhost:$PORT for $DIR"
