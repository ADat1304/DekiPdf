#!/bin/sh
set -eu

PORT="${PORT:-80}"
BACKEND_UPSTREAM="${BACKEND_UPSTREAM-http://backend:8000}"

API_BLOCK=""
if [ -n "$BACKEND_UPSTREAM" ] && [ "$BACKEND_UPSTREAM" != "none" ]; then
  API_BLOCK=$(cat <<EOF
    location /api/ {
        proxy_pass ${BACKEND_UPSTREAM};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 300s;
    }
EOF
)
fi

cat <<EOF > /etc/nginx/conf.d/default.conf
server {
    listen ${PORT};
    server_name _;

    client_max_body_size 64M;

    root /usr/share/nginx/html;
    index index.html;

    location ~* \.mjs$ {
        types { }
        default_type application/javascript;
        try_files \$uri =404;
    }

${API_BLOCK}

    location = /index.html {
        add_header Cache-Control "no-cache, no-store, must-revalidate";
    }

    location / {
        try_files \$uri \$uri/ /index.html;
    }
}
EOF
