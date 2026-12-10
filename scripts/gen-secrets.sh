#!/usr/bin/env bash
# Genera valores seguros para el .env del servidor. Cópialos y guárdalos en un gestor de contraseñas.
set -euo pipefail
echo "DATA_KEY=$(openssl rand -base64 48 | tr -d '\n')"
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"
echo "CRON_SECRET=$(openssl rand -hex 32)"
echo "ADMIN_PASSWORD=$(openssl rand -base64 24 | tr -d '/+=\n' | cut -c1-20)#A1"
echo
echo "• DATA_KEY: guárdala aparte; sin ella no se pueden leer los secretos de 2FA."
echo "• ADMIN_PASSWORD: solo crea el primer administrador; cámbiala luego en /admin/seguridad si quieres."
