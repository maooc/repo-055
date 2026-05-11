import { UserRole, SerialStatus } from '@prisma/client';
import { v4 as uuidv4 } from 'uuid';

const generateSchema = {
  body: {
    type: 'object',
    required: ['code_rule_id', 'quantity'],
    properties: {
      code_rule_id: { type: 'string', format: 'uuid' },
      quantity: { type: 'number', minimum: 1, maximum: 1000 },
      batch_no: { type: 'string', maxLength: 50 },
    },
    additionalProperties: false,
  },
  response: {
    201: {
      type: 'object',
      properties: {
        count: { type: 'number' },
        serial_numbers: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              serial_no: { type: 'string' },
              status: { type: 'string' },
            },
          },
        },
      },
    },
  },
};

const listSchema = {
  querystring: {
    type: 'object',
    properties: {
      status: { type: 'string' },
      code_rule_id: { type: 'string' },
      product_model: { type: 'string' },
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
              serial_no: { type: 'string' },
              status: { type: 'string' },
              product_model: { type: ['string', 'null'] },
              batch_no: { type: ['string', 'null'] },
              created_at: { type: 'string' },
            },
          },
        },
      },
    },
  },
};

const detailSchema = {
  params: {
    type: 'object',
    required: ['id'],
    properties: {
      id: { type: 'string' },
    },
  },
  response: {
    200: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        serial_no: { type: 'string' },
        status: { type: 'string' },
        product_model: { type: ['string', 'null'] },
        batch_no: { type: ['string', 'null'] },
        code_rule: { type: 'object' },
        created_at: { type: 'string' },
        lifecycle: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              status: { type: 'string' },
              timestamp: { type: 'string' },
            },
          },
        },
      },
    },
  },
};

const bindSchema = {
  body: {
    type: 'object',
    required: ['serial_no', 'product_model'],
    properties: {
      serial_no: { type: 'string' },
      product_model: { type: 'string', minLength: 1, maxLength: 50 },
    },
    additionalProperties: false,
  },
};

const lifecycleSchema = {
  params: {
    type: 'object',
    required: ['serial_no'],
    properties: {
      serial_no: { type: 'string' },
    },
  },
  response: {
    200: {
      type: 'object',
      properties: {
        serial_no: { type: 'string' },
        current_status: { type: 'string' },
        product_model: { type: ['string', 'null'] },
        lifecycle: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              event_type: { type: 'string' },
              status: { type: ['string', 'null'] },
              timestamp: { type: 'string' },
              operator_name: { type: ['string', 'null'] },
              operator_role: { type: ['string', 'null'] },
              details: { type: ['string', 'null'] },
            },
          },
        },
        scan_history: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              scan_type: { type: 'string' },
              source: { type: 'string' },
              result: { type: 'string' },
              scanned_at: { type: 'string' },
            },
          },
        },
      },
    },
  },
};

function generateSerialNo(prefix, pattern, index) {
  const timestamp = Date.now();
  const sequence = String(index).padStart(6, '0');
  const random = Math.random().toString(36).substring(2, 8).toUpperCase();
  
  let serial = pattern
    .replace('{prefix}', prefix)
    .replace('{timestamp}', timestamp)
    .replace('{sequence}', sequence)
    .replace('{random}', random);
  
  return `${prefix}-${uuidv4().substring(0, 8).toUpperCase()}-${sequence}`;
}

function canTransition(from, to) {
  const transitions = {
    [SerialStatus.generated]: [SerialStatus.printed, SerialStatus.voided],
    [SerialStatus.printed]: [SerialStatus.bound, SerialStatus.voided],
    [SerialStatus.bound]: [SerialStatus.voided],
    [SerialStatus.voided]: [],
  };
  
  return transitions[from]?.includes(to) || false;
}

function buildLifecycle(serialNo, auditLogs) {
  const lifecycle = [];
  
  lifecycle.push({
    status: SerialStatus.generated,
    timestamp: serialNo.created_at.toISOString(),
  });
  
  const relevantLogs = auditLogs
    .filter((log) => log.entity_id === serialNo.id && log.action === 'STATUS_CHANGE')
    .sort((a, b) => a.created_at - b.created_at);
  
  for (const log of relevantLogs) {
    try {
      const after = JSON.parse(log.after_value);
      lifecycle.push({
        status: after.status,
        timestamp: log.created_at.toISOString(),
      });
    } catch (e) {
    }
  }
  
  return lifecycle;
}

export default async function serialNumbersRoutes(fastify) {
  fastify.addHook('preHandler', fastify.authenticate);

  fastify.post('/serial-numbers/generate', { schema: generateSchema }, async function (request, reply) {
    const { user, body } = request;

    if (user.role !== UserRole.ADMIN) {
      return reply.code(403).send({ error: '只有管理员可以生成序列号' });
    }

    const codeRule = await fastify.prisma.code_rules.findUnique({
      where: { id: body.code_rule_id },
    });

    if (!codeRule) {
      return reply.code(404).send({ error: '编码规则不存在' });
    }

    const result = await fastify.prisma.$transaction(async (tx) => {
      const createdSerials = [];
      const maxRetries = 3;

      for (let i = 0; i < body.quantity; i++) {
        let serialNo = null;
        let success = false;
        
        for (let retry = 0; retry < maxRetries && !success; retry++) {
          try {
            const sn = generateSerialNo(codeRule.prefix, codeRule.pattern, i + 1);
            const serial = await tx.serial_numbers.create({
              data: {
                serial_no: sn,
                status: SerialStatus.generated,
                code_rule_id: codeRule.id,
                batch_no: body.batch_no,
              },
            });
            createdSerials.push(serial);
            success = true;
            serialNo = sn;
          } catch (e) {
            if (e.code !== 'P2002' || retry === maxRetries - 1) {
              throw e;
            }
          }
        }
      }

      return createdSerials;
    });

    await fastify.prisma.audit_logs.create({
      data: {
        entity_type: 'BATCH_SERIAL',
        entity_id: codeRule.id,
        action: 'GENERATE_BATCH',
        after_value: JSON.stringify({ count: result.length, batch_no: body.batch_no }),
        operator_id: user.id,
      },
    });

    return reply.code(201).send({
      count: result.length,
      serial_numbers: result.map((s) => ({
        id: s.id,
        serial_no: s.serial_no,
        status: s.status,
      })),
    });
  });

  fastify.get('/serial-numbers', { schema: listSchema }, async function (request, reply) {
    const { query } = request;
    const skip = query.skip || 0;
    const take = query.take || 20;

    const where = {};
    if (query.status) {
      where.status = query.status;
    }
    if (query.code_rule_id) {
      where.code_rule_id = query.code_rule_id;
    }
    if (query.product_model) {
      where.product_model = { contains: query.product_model };
    }

    const [total, data] = await Promise.all([
      fastify.prisma.serial_numbers.count({ where }),
      fastify.prisma.serial_numbers.findMany({
        where,
        skip,
        take,
        orderBy: { created_at: 'desc' },
      }),
    ]);

    return {
      total,
      data: data.map((s) => ({
        id: s.id,
        serial_no: s.serial_no,
        status: s.status,
        product_model: s.product_model,
        batch_no: s.batch_no,
        created_at: s.created_at.toISOString(),
      })),
    };
  });

  fastify.get('/serial-numbers/:id', { schema: detailSchema }, async function (request, reply) {
    const { params } = request;

    let serialNo = await fastify.prisma.serial_numbers.findUnique({
      where: { id: params.id },
      include: {
        code_rule: true,
      },
    });

    if (!serialNo) {
      serialNo = await fastify.prisma.serial_numbers.findFirst({
        where: { serial_no: params.id },
        include: {
          code_rule: true,
        },
      });
    }

    if (!serialNo) {
      return reply.code(404).send({ error: '序列号不存在' });
    }

    const auditLogs = await fastify.prisma.audit_logs.findMany({
      where: {
        entity_id: serialNo.id,
        entity_type: 'SERIAL_NUMBER',
      },
      orderBy: { created_at: 'asc' },
    });

    const lifecycle = buildLifecycle(serialNo, auditLogs);

    return {
      id: serialNo.id,
      serial_no: serialNo.serial_no,
      status: serialNo.status,
      product_model: serialNo.product_model,
      batch_no: serialNo.batch_no,
      code_rule: {
        id: serialNo.code_rule.id,
        name: serialNo.code_rule.name,
        prefix: serialNo.code_rule.prefix,
      },
      created_at: serialNo.created_at.toISOString(),
      lifecycle,
    };
  });

  fastify.post('/serial-numbers/bind', { schema: bindSchema }, async function (request, reply) {
    const { user, body } = request;

    if (user.role !== UserRole.OPERATOR && user.role !== UserRole.ADMIN) {
      return reply.code(403).send({ error: '只有操作员或管理员可以绑定产品' });
    }

    const serialNo = await fastify.prisma.serial_numbers.findUnique({
      where: { serial_no: body.serial_no },
    });

    if (!serialNo) {
      return reply.code(404).send({ error: '序列号不存在' });
    }

    if (serialNo.status === SerialStatus.voided) {
      return reply.code(400).send({ error: '该序列号已作废，无法操作' });
    }

    if (serialNo.status === SerialStatus.generated) {
      return reply.code(400).send({ error: '该序列号尚未打印确认，无法绑定产品' });
    }

    if (serialNo.status === SerialStatus.bound) {
      return reply.code(400).send({ error: '该序列号已绑定产品' });
    }

    const beforeStatus = serialNo.status;
    const beforeModel = serialNo.product_model;

    const updated = await fastify.prisma.serial_numbers.update({
      where: { id: serialNo.id },
      data: {
        status: SerialStatus.bound,
        product_model: body.product_model,
      },
    });

    await fastify.prisma.audit_logs.create({
      data: {
        entity_type: 'SERIAL_NUMBER',
        entity_id: serialNo.id,
        action: 'STATUS_CHANGE',
        before_value: JSON.stringify({ status: beforeStatus, product_model: beforeModel }),
        after_value: JSON.stringify({ status: SerialStatus.bound, product_model: body.product_model }),
        operator_id: user.id,
      },
    });

    await fastify.prisma.scan_events.create({
      data: {
        serial_no: body.serial_no,
        scan_type: 'internal',
        source: 'bind_product',
        result: `绑定产品: ${body.product_model}`,
        scanned_by_id: user.id,
      },
    });

    return {
      id: updated.id,
      serial_no: updated.serial_no,
      status: updated.status,
      product_model: updated.product_model,
    };
  });

  fastify.get('/serial-numbers/:serial_no/lifecycle', { schema: lifecycleSchema }, async function (request, reply) {
    const { params } = request;

    let serialNo = await fastify.prisma.serial_numbers.findUnique({
      where: { serial_no: params.serial_no },
      include: {
        code_rule: true,
      },
    });

    if (!serialNo) {
      serialNo = await fastify.prisma.serial_numbers.findFirst({
        where: { id: params.serial_no },
        include: {
          code_rule: true,
        },
      });
    }

    if (!serialNo) {
      return reply.code(404).send({ error: '序列号不存在' });
    }

    const [auditLogs, scanEvents] = await Promise.all([
      fastify.prisma.audit_logs.findMany({
        where: {
          entity_id: serialNo.id,
        },
        orderBy: { created_at: 'asc' },
      }),
      fastify.prisma.scan_events.findMany({
        where: {
          serial_no: serialNo.serial_no,
        },
        orderBy: { scanned_at: 'asc' },
      }),
    ]);

    const operatorIds = auditLogs
      .filter((log) => log.operator_id)
      .map((log) => log.operator_id);
    
    const uniqueOperatorIds = [...new Set(operatorIds)];
    
    const operators = {};
    if (uniqueOperatorIds.length > 0) {
      const operatorList = await fastify.prisma.users.findMany({
        where: {
          id: { in: uniqueOperatorIds },
        },
      });
      for (const op of operatorList) {
        operators[op.id] = { name: op.name, role: op.role };
      }
    }

    const lifecycle = [];

    lifecycle.push({
      event_type: 'GENERATED',
      status: SerialStatus.generated,
      timestamp: serialNo.created_at.toISOString(),
      operator_name: null,
      operator_role: null,
      details: `根据规则 ${serialNo.code_rule.name} 生成序列号`,
    });

    for (const log of auditLogs) {
      let eventType = log.action;
      let status = null;
      let details = null;
      let operatorInfo = log.operator_id ? operators[log.operator_id] : null;

      if (log.action === 'STATUS_CHANGE') {
        try {
          const before = log.before_value ? JSON.parse(log.before_value) : {};
          const after = log.after_value ? JSON.parse(log.after_value) : {};
          
          if (after.status === SerialStatus.printed) {
            eventType = 'PRINTED';
            status = SerialStatus.printed;
            details = '打印确认完成';
          } else if (after.status === SerialStatus.bound) {
            eventType = 'BOUND';
            status = SerialStatus.bound;
            details = `绑定产品: ${after.product_model || 'N/A'}`;
          } else if (after.status === SerialStatus.voided) {
            eventType = 'VOIDED';
            status = SerialStatus.voided;
            details = '序列号已作废';
          }
        } catch (e) {
          details = log.after_value;
        }
      } else if (log.action === 'CREATE') {
        eventType = 'CREATED';
        details = '创建记录';
      }

      lifecycle.push({
        event_type: eventType,
        status,
        timestamp: log.created_at.toISOString(),
        operator_name: operatorInfo?.name || null,
        operator_role: operatorInfo?.role || null,
        details,
      });
    }

    return {
      serial_no: serialNo.serial_no,
      current_status: serialNo.status,
      product_model: serialNo.product_model,
      lifecycle,
      scan_history: scanEvents.map((e) => ({
        scan_type: e.scan_type,
        source: e.source,
        result: e.result,
        scanned_at: e.scanned_at.toISOString(),
      })),
    };
  });
}
