import { PrismaClient, UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

const SALT_ROUNDS = 10;

async function main() {
  console.log('Seeding database...');

  const hashedPassword = await bcrypt.hash('password123', SALT_ROUNDS);

  const admin = await prisma.users.upsert({
    where: { username: 'admin' },
    update: {},
    create: {
      username: 'admin',
      password_hash: hashedPassword,
      role: UserRole.ADMIN,
      name: '编码管理员',
    },
  });
  console.log('Created admin user:', admin.username);

  const operator = await prisma.users.upsert({
    where: { username: 'operator' },
    update: {},
    create: {
      username: 'operator',
      password_hash: hashedPassword,
      role: UserRole.OPERATOR,
      name: '生产操作员',
    },
  });
  console.log('Created operator user:', operator.username);

  const afterSales = await prisma.users.upsert({
    where: { username: 'aftersales' },
    update: {},
    create: {
      username: 'aftersales',
      password_hash: hashedPassword,
      role: UserRole.AFTER_SALES,
      name: '售后用户',
    },
  });
  console.log('Created after sales user:', afterSales.username);

  const defaultRule = await prisma.code_rules.upsert({
    where: { id: '00000000-0000-0000-0000-000000000001' },
    update: {},
    create: {
      id: '00000000-0000-0000-0000-000000000001',
      name: '默认产品编码规则',
      prefix: 'PRD',
      pattern: '{prefix}-{timestamp}-{sequence}',
      description: '适用于所有产品的默认编码规则，格式为前缀-时间戳-序列号',
      created_by_id: admin.id,
    },
  });
  console.log('Created default code rule:', defaultRule.name);

  console.log('Seeding completed!');
  console.log('\nDefault credentials:');
  console.log('  Admin: admin / password123');
  console.log('  Operator: operator / password123');
  console.log('  After Sales: aftersales / password123');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
