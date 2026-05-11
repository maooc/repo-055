import { UserRole, SerialStatus } from '@prisma/client';

const publicVerifySchema = {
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
        valid: { type: 'boolean' },
        status: { type: 'string' },
        product_model: { type: ['string', 'null'] },
        scan_count: { type: 'number' },
        first_scan_at: { type: ['string', 'null'] },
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

const internalScanSchema = {
  body: {
    type: 'object',
    required: ['serial_no', 'source'],
    properties: {
      serial_no: { type: 'string' },
      source: { type: 'string', minLength: 1, maxLength: 50 },
      note: { type: 'string', maxLength: 200 },
    },
    additionalProperties: false,
  },
};

export default async function scanRoutes(fastify) {
  fastify.get('/verify/:serial_no', { schema: publicVerifySchema }, async function (request, reply) {
    const { params } = request;

    const serialNo = await fastify.prisma.serial_numbers.findUnique({
      where: { serial_no: params.serial_no },
      include: {
        code_rule: true,
      },
    });

    if (!serialNo) {
      await fastify.prisma.scan_events.create({
        data: {
          serial_no: params.serial_no,
          scan_type: 'public',
          source: 'public_api',
          result: '无效序列号',
        },
      });

      return {
        valid: false,
        status: 'invalid',
        product_model: null,
        scan_count: 0,
        first_scan_at: null,
        lifecycle: [],
      };
    }

    const scanEvents = await fastify.prisma.scan_events.findMany({
      where: {
        serial_no: params.serial_no,
      },
      orderBy: { scanned_at: 'asc' },
    });

    const auditLogs = await fastify.prisma.audit_logs.findMany({
      where: {
        entity_id: serialNo.id,
        entity_type: 'SERIAL_NUMBER',
      },
      orderBy: { created_at: 'asc' },
    });

    const lifecycle = [];
    lifecycle.push({
      status: SerialStatus.generated,
      timestamp: serialNo.created_at.toISOString(),
    });

    for (const log of auditLogs) {
      if (log.action === 'STATUS_CHANGE') {
        try {
          const after = JSON.parse(log.after_value);
          lifecycle.push({
            status: after.status,
            timestamp: log.created_at.toISOString(),
          });
        } catch (e) {}
      }
    }

    await fastify.prisma.scan_events.create({
      data: {
        serial_no: params.serial_no,
        scan_type: 'public',
        source: 'public_api',
        result: `查询成功，状态: ${serialNo.status}`,
      },
    });

    const publicScans = scanEvents.filter((s) => s.scan_type === 'public');

    return {
      valid: serialNo.status !== SerialStatus.voided,
      status: serialNo.status,
      product_model: serialNo.product_model,
      scan_count: publicScans.length + 1,
      first_scan_at: publicScans.length > 0 ? publicScans[0].scanned_at.toISOString() : new Date().toISOString(),
      lifecycle,
    };
  });

  fastify.post('/scan/internal', { schema: internalScanSchema, preHandler: fastify.authenticate }, async function (request, reply) {
    const { user, body } = request;

    if (user.role === UserRole.AFTER_SALES) {
      return reply.code(403).send({ error: '售后用户无内部扫码权限' });
    }

    const serialNo = await fastify.prisma.serial_numbers.findUnique({
      where: { serial_no: body.serial_no },
    });

    if (!serialNo) {
      return reply.code(404).send({ error: '序列号不存在' });
    }

    const event = await fastify.prisma.scan_events.create({
      data: {
        serial_no: body.serial_no,
        scan_type: 'internal',
        source: body.source,
        result: body.note || `内部扫码，当前状态: ${serialNo.status}`,
        scanned_by_id: user.id,
      },
    });

    return {
      id: event.id,
      serial_no: event.serial_no,
      scan_type: event.scan_type,
      source: event.source,
      scanned_at: event.scanned_at.toISOString(),
      serial_status: serialNo.status,
      product_model: serialNo.product_model,
    };
  });

  fastify.get('/scan/history/:serial_no', { preHandler: fastify.authenticate }, async function (request, reply) {
    const { params, query } = request;
    const skip = query.skip || 0;
    const take = query.take || 20;

    const [total, events] = await Promise.all([
      fastify.prisma.scan_events.count({
        where: { serial_no: params.serial_no },
      }),
      fastify.prisma.scan_events.findMany({
        where: { serial_no: params.serial_no },
        skip,
        take,
        orderBy: { scanned_at: 'desc' },
      }),
    ]);

    return {
      total,
      data: events.map((e) => ({
        id: e.id,
        serial_no: e.serial_no,
        scan_type: e.scan_type,
        source: e.source,
        result: e.result,
        scanned_by_id: e.scanned_by_id,
        scanned_at: e.scanned_at.toISOString(),
      })),
    };
  });
}
