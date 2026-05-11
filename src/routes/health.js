const healthSchema = {
  response: {
    200: {
      type: 'object',
      properties: {
        status: { type: 'string' },
        timestamp: { type: 'string' },
        database: { type: 'string' },
      },
    },
  },
};

export default async function healthRoutes(fastify) {
  fastify.get('/health', { schema: healthSchema }, async function (request, reply) {
    let dbStatus = 'unknown';

    try {
      await fastify.prisma.$queryRaw`SELECT 1`;
      dbStatus = 'connected';
    } catch (e) {
      dbStatus = 'disconnected';
      return reply.code(503).send({
        status: 'unhealthy',
        timestamp: new Date().toISOString(),
        database: dbStatus,
      });
    }

    return {
      status: 'healthy',
      timestamp: new Date().toISOString(),
      database: dbStatus,
    };
  });
}
