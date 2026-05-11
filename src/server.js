import Fastify from 'fastify';
import { PrismaClient } from '@prisma/client';
import fastifyJwt from '@fastify/jwt';

const fastify = Fastify({ logger: true });
const prisma = new PrismaClient();

fastify.decorate('prisma', prisma);

fastify.register(fastifyJwt, {
  secret: process.env.JWT_SECRET || 'fallback-secret-change-in-production',
});

fastify.decorate('authenticate', async function (request, reply) {
  try {
    const decoded = await request.jwtVerify();
    const user = await prisma.users.findUnique({
      where: { id: decoded.userId },
    });
    if (!user) {
      reply.code(401).send({ error: '用户不存在' });
    }
    request.user = user;
  } catch (err) {
    reply.code(401).send({ error: '未授权的访问' });
  }
});

fastify.addHook('onClose', async () => {
  await prisma.$disconnect();
});

import authRoutes from './routes/auth.js';
import codeRulesRoutes from './routes/codeRules.js';
import serialNumbersRoutes from './routes/serialNumbers.js';
import printJobsRoutes from './routes/printJobs.js';
import scanRoutes from './routes/scan.js';
import auditRoutes from './routes/audit.js';
import healthRoutes from './routes/health.js';

fastify.register(authRoutes, { prefix: '/api' });
fastify.register(codeRulesRoutes, { prefix: '/api' });
fastify.register(serialNumbersRoutes, { prefix: '/api' });
fastify.register(printJobsRoutes, { prefix: '/api' });
fastify.register(scanRoutes, { prefix: '/api' });
fastify.register(auditRoutes, { prefix: '/api' });
fastify.register(healthRoutes, { prefix: '/api' });

export async function startServer() {
  try {
    const port = process.env.PORT || 3000;
    await fastify.listen({ port: port, host: '0.0.0.0' });
    console.log(`Server running on http://0.0.0.0:${port}`);
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  startServer();
}

export default startServer;
