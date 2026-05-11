import { UserRole } from '@prisma/client';

const createRuleSchema = {
  body: {
    type: 'object',
    required: ['name', 'prefix', 'pattern'],
    properties: {
      name: { type: 'string', minLength: 1, maxLength: 100 },
      prefix: { type: 'string', minLength: 1, maxLength: 20 },
      pattern: { type: 'string', minLength: 1, maxLength: 200 },
      description: { type: 'string', maxLength: 500 },
    },
    additionalProperties: false,
  },
  response: {
    201: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        prefix: { type: 'string' },
        pattern: { type: 'string' },
        description: { type: ['string', 'null'] },
        created_at: { type: 'string' },
      },
    },
  },
};

const listRulesSchema = {
  response: {
    200: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          prefix: { type: 'string' },
          pattern: { type: 'string' },
          description: { type: ['string', 'null'] },
          created_at: { type: 'string' },
          serial_count: { type: 'number' },
        },
      },
    },
  },
};

export default async function codeRulesRoutes(fastify) {
  fastify.addHook('preHandler', fastify.authenticate);

  fastify.post('/code-rules', { schema: createRuleSchema }, async function (request, reply) {
    const { user, body } = request;

    if (user.role !== UserRole.ADMIN) {
      return reply.code(403).send({ error: '只有管理员可以创建编码规则' });
    }

    const rule = await fastify.prisma.code_rules.create({
      data: {
        name: body.name,
        prefix: body.prefix,
        pattern: body.pattern,
        description: body.description,
        created_by_id: user.id,
      },
    });

    await fastify.prisma.audit_logs.create({
      data: {
        entity_type: 'CODE_RULE',
        entity_id: rule.id,
        action: 'CREATE',
        after_value: JSON.stringify(rule),
        operator_id: user.id,
      },
    });

    return reply.code(201).send({
      id: rule.id,
      name: rule.name,
      prefix: rule.prefix,
      pattern: rule.pattern,
      description: rule.description,
      created_at: rule.created_at.toISOString(),
    });
  });

  fastify.get('/code-rules', { schema: listRulesSchema }, async function (request, reply) {
    const rules = await fastify.prisma.code_rules.findMany({
      include: {
        _count: {
          select: { serial_numbers: true },
        },
      },
      orderBy: {
        created_at: 'desc',
      },
    });

    return rules.map((rule) => ({
      id: rule.id,
      name: rule.name,
      prefix: rule.prefix,
      pattern: rule.pattern,
      description: rule.description,
      created_at: rule.created_at.toISOString(),
      serial_count: rule._count.serial_numbers,
    }));
  });
}
