import { UserRole, SerialStatus, PrintJobStatus } from '@prisma/client';

const createJobSchema = {
  body: {
    type: 'object',
    required: ['serial_numbers'],
    properties: {
      serial_numbers: {
        type: 'array',
        items: { type: 'string' },
        minItems: 1,
        maxItems: 100,
      },
    },
    additionalProperties: false,
  },
};

const confirmPrintSchema = {
  params: {
    type: 'object',
    required: ['id'],
    properties: {
      id: { type: 'string', format: 'uuid' },
    },
  },
};

export default async function printJobsRoutes(fastify) {
  fastify.addHook('preHandler', fastify.authenticate);

  fastify.post('/print-jobs', { schema: createJobSchema }, async function (request, reply) {
    const { user, body } = request;

    if (user.role !== UserRole.OPERATOR && user.role !== UserRole.ADMIN) {
      return reply.code(403).send({ error: '只有操作员或管理员可以创建打印任务' });
    }

    const serialNos = body.serial_numbers;

    const existingSerials = await fastify.prisma.serial_numbers.findMany({
      where: {
        serial_no: { in: serialNos },
      },
      include: {
        print_jobs: true,
      },
    });

    if (existingSerials.length !== serialNos.length) {
      const found = existingSerials.map((s) => s.serial_no);
      const missing = serialNos.filter((sn) => !found.includes(sn));
      return reply.code(404).send({ error: `部分序列号不存在: ${missing.join(', ')}` });
    }

    for (const serial of existingSerials) {
      if (serial.status !== SerialStatus.generated) {
        return reply.code(400).send({ 
          error: `序列号 ${serial.serial_no} 状态异常，只能打印状态为 generated 的序列号` 
        });
      }
      if (serial.print_jobs && serial.print_jobs.status === PrintJobStatus.pending) {
        return reply.code(400).send({ 
          error: `序列号 ${serial.serial_no} 已有待确认的打印任务` 
        });
      }
    }

    const result = await fastify.prisma.$transaction(async (tx) => {
      const jobs = [];
      for (const serial of existingSerials) {
        const job = await tx.print_jobs.create({
          data: {
            serial_number_id: serial.id,
            status: PrintJobStatus.pending,
            created_by_id: user.id,
          },
        });
        jobs.push(job);
      }
      return jobs;
    });

    for (const job of result) {
      await fastify.prisma.audit_logs.create({
        data: {
          entity_type: 'PRINT_JOB',
          entity_id: job.id,
          action: 'CREATE',
          after_value: JSON.stringify({ serial_number_id: job.serial_number_id }),
          operator_id: user.id,
        },
      });
    }

    return reply.code(201).send({
      count: result.length,
      print_jobs: result.map((j) => ({
        id: j.id,
        serial_number_id: j.serial_number_id,
        status: j.status,
        created_at: j.created_at.toISOString(),
      })),
    });
  });

  fastify.post('/print-jobs/:id/confirm', { schema: confirmPrintSchema }, async function (request, reply) {
    const { user, params } = request;

    if (user.role !== UserRole.OPERATOR && user.role !== UserRole.ADMIN) {
      return reply.code(403).send({ error: '只有操作员或管理员可以确认打印' });
    }

    const printJob = await fastify.prisma.print_jobs.findUnique({
      where: { id: params.id },
      include: {
        serial_number: true,
      },
    });

    if (!printJob) {
      return reply.code(404).send({ error: '打印任务不存在' });
    }

    if (printJob.status === PrintJobStatus.confirmed) {
      return reply.code(400).send({ error: '该打印任务已确认' });
    }

    if (printJob.status === PrintJobStatus.cancelled) {
      return reply.code(400).send({ error: '该打印任务已取消' });
    }

    if (printJob.serial_number.status === SerialStatus.voided) {
      return reply.code(400).send({ error: '该序列号已作废' });
    }

    const result = await fastify.prisma.$transaction(async (tx) => {
      const updatedJob = await tx.print_jobs.update({
        where: { id: printJob.id },
        data: {
          status: PrintJobStatus.confirmed,
          confirmed_by_id: user.id,
          confirmed_at: new Date(),
        },
      });

      const updatedSerial = await tx.serial_numbers.update({
        where: { id: printJob.serial_number_id },
        data: {
          status: SerialStatus.printed,
        },
      });

      return { job: updatedJob, serial: updatedSerial };
    });

    await fastify.prisma.audit_logs.create({
      data: {
        entity_type: 'PRINT_JOB',
        entity_id: printJob.id,
        action: 'CONFIRM',
        after_value: JSON.stringify({ status: PrintJobStatus.confirmed }),
        operator_id: user.id,
      },
    });

    await fastify.prisma.audit_logs.create({
      data: {
        entity_type: 'SERIAL_NUMBER',
        entity_id: printJob.serial_number_id,
        action: 'STATUS_CHANGE',
        before_value: JSON.stringify({ status: SerialStatus.generated }),
        after_value: JSON.stringify({ status: SerialStatus.printed }),
        operator_id: user.id,
      },
    });

    return {
      print_job: {
        id: result.job.id,
        status: result.job.status,
        confirmed_at: result.job.confirmed_at.toISOString(),
      },
      serial_number: {
        id: result.serial.id,
        serial_no: result.serial.serial_no,
        status: result.serial.status,
      },
    };
  });

  fastify.get('/print-jobs', async function (request, reply) {
    const { query } = request;
    const skip = query.skip || 0;
    const take = query.take || 20;

    const where = {};
    if (query.status) {
      where.status = query.status;
    }

    const [total, data] = await Promise.all([
      fastify.prisma.print_jobs.count({ where }),
      fastify.prisma.print_jobs.findMany({
        where,
        skip,
        take,
        include: {
          serial_number: true,
        },
        orderBy: { created_at: 'desc' },
      }),
    ]);

    return {
      total,
      data: data.map((j) => ({
        id: j.id,
        status: j.status,
        serial_number: {
          id: j.serial_number.id,
          serial_no: j.serial_number.serial_no,
          status: j.serial_number.status,
        },
        created_at: j.created_at.toISOString(),
        confirmed_at: j.confirmed_at?.toISOString(),
      })),
    };
  });
}
