#!/bin/bash
set -e

echo "======================================"
echo "  Serial Number System Starting Up"
echo "======================================"
echo ""

PGDATA=/var/lib/postgresql/data
DB_USER="${POSTGRES_USER:-postgres}"
DB_PASSWORD="${POSTGRES_PASSWORD:-postgres}"
DB_NAME="${POSTGRES_DB:-serial_system}"

echo "[1/6] Starting PostgreSQL..."

if [ ! -d "$PGDATA/base" ]; then
    echo "      Initializing PostgreSQL data directory..."
    su - postgres -c "/usr/lib/postgresql/15/bin/initdb -D $PGDATA"
    echo "      Configuring PostgreSQL..."
    su - postgres -c "echo 'host all all 0.0.0.0/0 md5' >> $PGDATA/pg_hba.conf"
    su - postgres -c "echo \"listen_addresses='*'\" >> $PGDATA/postgresql.conf"
fi

su - postgres -c "/usr/lib/postgresql/15/bin/pg_ctl -D $PGDATA start"

echo "      Waiting for PostgreSQL to start..."
MAX_RETRIES=30
RETRY_COUNT=0

while ! su - postgres -c "psql -c '\q'" 2>/dev/null; do
  RETRY_COUNT=$((RETRY_COUNT + 1))
  if [ $RETRY_COUNT -ge $MAX_RETRIES ]; then
    echo "ERROR: Could not connect to PostgreSQL after $MAX_RETRIES attempts"
    exit 1
  fi
  echo "      Attempt $RETRY_COUNT/$MAX_RETRIES - PostgreSQL is unavailable - sleeping"
  sleep 1
done

echo "      PostgreSQL is up and running!"
echo ""

echo "[2/6] Setting up database and user..."

DB_EXISTS=$(su - postgres -c "psql -t -c \"SELECT 1 FROM pg_database WHERE datname='$DB_NAME'\"" | tr -d '[:space:]')

if [ -z "$DB_EXISTS" ] || [ "$DB_EXISTS" != "1" ]; then
  echo "      Creating database $DB_NAME..."
  su - postgres -c "psql -c \"CREATE DATABASE $DB_NAME;\""
  echo "      Database created!"
else
  echo "      Database $DB_NAME already exists"
fi

USER_EXISTS=$(su - postgres -c "psql -t -c \"SELECT 1 FROM pg_roles WHERE rolname='$DB_USER'\"" | tr -d '[:space:]')

if [ -z "$USER_EXISTS" ] || [ "$USER_EXISTS" != "1" ]; then
  echo "      Creating user $DB_USER..."
  su - postgres -c "psql -c \"CREATE USER $DB_USER WITH PASSWORD '$DB_PASSWORD';\""
  su - postgres -c "psql -c \"ALTER ROLE $DB_USER WITH SUPERUSER;\""
  echo "      User created!"
else
  echo "      User $DB_USER already exists"
fi

echo ""

echo "[3/6] Running Prisma Generate..."
npx prisma generate
echo "      Prisma Generate completed!"
echo ""

echo "[4/6] Running Prisma Migrate Deploy..."
echo "      This will apply all pending migrations..."
npx prisma migrate deploy
echo "      Migrate Deploy completed!"
echo ""

echo "[5/6] Checking if seed data needs to be applied..."

USER_COUNT=$(su - postgres -c "psql -d $DB_NAME -t -c \"SELECT COUNT(*) FROM users;\"" 2>/dev/null | tr -d '[:space:]')

echo "      Current users in database: $USER_COUNT"

if [ -z "$USER_COUNT" ] || [ "$USER_COUNT" = "0" ] || [ "$USER_COUNT" = "" ]; then
  echo "      No seed data found. Running seed..."
  echo ""
  echo "      ======================================"
  echo "      Seeding Database..."
  echo "      ======================================"
  node prisma/seed.js
  echo ""
  echo "      Seed completed!"
else
  echo "      Seed data already exists. Skipping seed."
fi

echo ""

echo "[6/6] Starting Application Server..."
echo "======================================"
echo "  System Ready!"
echo "  API: http://localhost:$PORT"
echo "  Health: http://localhost:$PORT/api/health"
echo "======================================"
echo ""

exec npm run start
