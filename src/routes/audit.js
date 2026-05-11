import { UserRole } from '@prisma/client';

const auditListSchema = {
  querystring: {
    type: 'object',
    properties: {
      entity_type: { type: 'string' },
      entity_id: { type: 'string' },
      action: { type: 'string' },
      operator_id: { type: 'string' },
      skip: { type: 'number', minimum: 0 },
      take: { type: 'number', minimum: 1, maximum: 100 },
    },
  },
  response: {
    200: {
      type: 'object',
      properties: {
        total: { type: 'number' },
        data: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              entity_type: { type: 'string' },
              entity_id: { type: 'string' },
              action: { type: 'string' },
              before_value: { type: ['string', 'null'] },
              after_value: { type: ['string', 'null'] },
              operator_id: { type: ['string', 'null'] },
              created_at: { type: 'string' },
            },
          },
        },
      },
    },
  },
};

export default async function auditRoutes(fastify) {
  fastify.addHook('preHandler', fastify.authenticate);

  fastify.get('/audit-logs', { schema: auditListSchema }, async function (request, reply) {
    const { user, query } = request;

    if (user.role !== UserRole.ADMIN && user.role !== UserRole.AFTER_SALES) {
      return reply.code(403).send({ error: '只有管理员或售后用户可以查看审计日志' });
    }

    const skip = query.skip || 0;
    const take = query.take || 20;

    const where = {};
    if (query.entity_type) {
      where.entity_type = query.entity_type;
    }
    if (query.entity_id) {
      where.entity_id = query.entity_id;
    }
    if (query.action) {
      where.action = query.action;
    }
    if (query.operator_id) {
      where.operator_id = query.operator_id;
    }

    const [total, logs] = await Promise.all([
      fastify.prisma.audit_logs.count({ where }),
      fastify.prisma.audit_logs.findMany({
        where,
        skip,
        take,
        orderBy: { created_at: 'desc' },
      }),
    ]);

    return {
      total,
      data: logs.map((log) => ({
        id: log.id,
        entity_type: log.entity_type,
        entity_id: log.entity_id,
        action: log.action,
        before_value: log.before_value,
        after_value: log.after_value,
        operator_id: log.operator_id,
        created_at: log.created_at.toISOString(),
      })),
    };
  });
}
