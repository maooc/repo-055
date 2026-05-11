FROM node:20-bookworm

ENV POSTGRES_USER=postgres
ENV POSTGRES_PASSWORD=postgres
ENV POSTGRES_DB=serial_system
ENV DATABASE_URL=postgresql://postgres:postgres@localhost:5432/serial_system?schema=public
ENV JWT_SECRET=serial-system-super-secret-jwt-key-min-32-characters
ENV NODE_ENV=development
ENV PORT=3000

RUN apt-get update && apt-get install -y \
    curl \
    git \
    postgresql \
    postgresql-contrib \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json* ./

RUN npm install

COPY . .

RUN npx prisma generate

RUN chmod +x /app/entrypoint.sh

RUN git config --global user.email "docker@localhost" && git config --global user.name "Docker Build" && git init && git add -A && git commit -m "Initial baseline"

EXPOSE 3000

ENTRYPOINT ["/app/entrypoint.sh"]