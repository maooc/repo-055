import bcrypt from 'bcryptjs';

const authSchema = {
  body: {
    type: 'object',
    required: ['username', 'password'],
    properties: {
      username: { type: 'string', minLength: 1 },
      password: { type: 'string', minLength: 1 },
    },
    additionalProperties: false,
  },
  response: {
    200: {
      type: 'object',
      properties: {
        token: { type: 'string' },
        user: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            username: { type: 'string' },
            name: { type: 'string' },
            role: { type: 'string' },
          },
        },
      },
    },
  },
};

export default async function authRoutes(fastify) {
  fastify.post('/login', { schema: authSchema }, async function (request, reply) {
    const { username, password } = request.body;

    const user = await fastify.prisma.users.findUnique({
      where: { username },
    });

    if (!user) {
      return reply.code(401).send({ error: '用户名或密码错误' });
    }

    const passwordMatch = await bcrypt.compare(password, user.password_hash);

    if (!passwordMatch) {
      return reply.code(401).send({ error: '用户名或密码错误' });
    }

    const token = fastify.jwt.sign({
      userId: user.id,
      username: user.username,
      role: user.role,
    }, { expiresIn: '24h' });

    await fastify.prisma.audit_logs.create({
      data: {
        entity_type: 'USER',
        entity_id: user.id,
        action: 'LOGIN',
        operator_id: user.id,
      },
    });

    return {
      token,
      user: {
        id: user.id,
        username: user.username,
        name: user.name,
        role: user.role,
      },
    };
  });
}
