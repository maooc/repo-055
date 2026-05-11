# 条码标签与序列号生命周期系统 (MVP)

基于 Node.js 20 + Fastify + Prisma + PostgreSQL 的企业级序列号管理系统 MVP。

## 核心特性

1. **全局唯一编码** - `serial_no` 唯一约束 + 数据库事务 + 重复重试机制，保证批量生成不重复
2. **生命周期状态机** - `generated → printed → bound → voided`，严格的状态流转校验
3. **Mock 打印服务** - 仅记录打印任务状态，不依赖真实设备
4. **公开防伪查询** - 无需鉴权的公开查询接口
5. **审计日志** - 完整记录所有关键操作

## 技术栈

- Node.js 20+
- Fastify (Web 框架)
- Prisma (ORM)
- PostgreSQL 15
- JWT (认证，有效期 24 小时)
- JSON Schema (参数校验)

---

## 一键启动 (Docker 单文件)

### 1. 构建镜像

```bash
docker build -t serial-system .
```

### 2. 启动容器

```bash
docker run -d -p 18055:3000 --name docker-question-055 serial-system
```

### 3. 查看启动日志

```bash
docker logs -f docker-question-055
```

### 4. 验证服务

```bash
curl http://127.0.0.1:18055/api/health
```

**预期响应：**
```json
{
  "status": "healthy",
  "timestamp": "2026-05-02T...",
  "database": "connected"
}
```

---

## 默认用户 (Seed 自动创建)

| 用户名 | 密码 | 角色 | 权限 |
|--------|------|------|------|
| admin | password123 | ADMIN | 创建规则、生成序列号、全部操作 |
| operator | password123 | OPERATOR | 打印确认、绑定产品、内部扫码 |
| aftersales | password123 | AFTER_SALES | 查看审计日志、防伪查询 |

---

## 数据表设计 (6张)

| 表名 | 说明 |
|------|------|
| users | 用户表 (ADMIN/OPERATOR/AFTER_SALES 三种角色) |
| code_rules | 编码规则表 |
| serial_numbers | 序列号表 (serial_no 唯一约束) |
| print_jobs | 打印任务表 (MockPrintProvider) |
| scan_events | 扫码事件表 (internal/public) |
| audit_logs | 审计日志表 |

---

## 状态机流转

```
generated (已生成) → printed (已打印) → bound (已绑定) → voided (已作废)
     ↓                    ↓                     ↓
  voided               voided                voided
```

**规则：**
- 未 `printed` 不能 `bound`
- `voided` 后不能再操作

---

## API 清单

| 方法 | 路径 | 说明 | 鉴权 |
|------|------|------|------|
| POST | /api/login | 登录 (JWT 24小时) | 否 |
| GET | /api/health | 健康检查 | 否 |
| GET | /api/verify/:serial_no | 公开防伪查询 | 否 |
| POST | /api/code-rules | 创建编码规则 | 管理员 |
| GET | /api/code-rules | 编码规则列表 | 已登录 |
| POST | /api/serial-numbers/generate | 批量生成序列号 (事务保证) | 管理员 |
| GET | /api/serial-numbers | 序列号列表 | 已登录 |
| GET | /api/serial-numbers/:id | 序列号详情 (含生命周期) | 已登录 |
| GET | /api/serial-numbers/:serial_no/lifecycle | **生命周期历史 (独立接口)** | 已登录 |
| POST | /api/serial-numbers/bind | 绑定产品 | 操作员/管理员 |
| POST | /api/print-jobs | 创建打印任务 | 操作员/管理员 |
| POST | /api/print-jobs/:id/confirm | 确认打印 | 操作员/管理员 |
| GET | /api/print-jobs | 打印任务列表 | 已登录 |
| POST | /api/scan/internal | 内部扫码记录 | 操作员/管理员 |
| GET | /api/scan/history/:serial_no | 扫码历史 | 已登录 |
| GET | /api/audit-logs | 审计列表 | 管理员/售后 |

---

## 完整验收流程

### 步骤 1: 登录获取 Token

```bash
# 管理员登录
ADMIN_TOKEN=$(curl -s -X POST http://localhost:3000/api/login \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"password123"}' | \
  python3 -c "import sys,json; print(json.load(sys.stdin)['token'])")

echo "ADMIN_TOKEN: $ADMIN_TOKEN"

# 操作员登录
OPERATOR_TOKEN=$(curl -s -X POST http://localhost:3000/api/login \
  -H "Content-Type: application/json" \
  -d '{"username":"operator","password":"password123"}' | \
  python3 -c "import sys,json; print(json.load(sys.stdin)['token'])")

echo "OPERATOR_TOKEN: $OPERATOR_TOKEN"

# 售后用户登录
AFTER_SALES_TOKEN=$(curl -s -X POST http://localhost:3000/api/login \
  -H "Content-Type: application/json" \
  -d '{"username":"aftersales","password":"password123"}' | \
  python3 -c "import sys,json; print(json.load(sys.stdin)['token'])")

echo "AFTER_SALES_TOKEN: $AFTER_SALES_TOKEN"
```

### 步骤 2: 查看已有编码规则

```bash
curl -s http://localhost:3000/api/code-rules \
  -H "Authorization: Bearer $ADMIN_TOKEN" | python3 -m json.tool
```

**记录规则 ID：**
```bash
RULE_ID=$(curl -s http://localhost:3000/api/code-rules \
  -H "Authorization: Bearer $ADMIN_TOKEN" | \
  python3 -c "import sys,json; print(json.load(sys.stdin)[0]['id'])")

echo "编码规则ID: $RULE_ID"
```

### 步骤 3: 批量生成 10 个序列号

```bash
curl -s -X POST http://localhost:3000/api/serial-numbers/generate \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -d "{
    \"code_rule_id\": \"$RULE_ID\",
    \"quantity\": 10,
    \"batch_no\": \"BATCH-2026-001\"
  }" | python3 -m json.tool
```

### 步骤 4: 查看生成的序列号

```bash
curl -s "http://localhost:3000/api/serial-numbers?status=generated&take=5" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | python3 -m json.tool
```

**保存第一个序列号用于测试：**
```bash
TEST_SN=$(curl -s "http://localhost:3000/api/serial-numbers?status=generated&take=1" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | \
  python3 -c "import sys,json; d=json.load(sys.stdin); print(d['data'][0]['serial_no'] if d['data'] else '')")

echo "测试序列号: $TEST_SN"
```

### 步骤 5: 尝试未打印直接绑定 (应该失败)

**验证状态机规则：未 printed 不能 bound**

```bash
curl -s -X POST http://localhost:3000/api/serial-numbers/bind \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $OPERATOR_TOKEN" \
  -d "{
    \"serial_no\": \"$TEST_SN\",
    \"product_model\": \"PRODUCT-X1\"
  }" | python3 -m json.tool
```

**预期响应 (400 错误)：**
```json
{
  "error": "该序列号尚未打印确认，无法绑定产品"
}
```

### 步骤 6: 创建打印任务并确认打印

**获取前 3 个序列号创建打印任务：**
```bash
# 获取序列号列表
SN_LIST_JSON=$(curl -s "http://localhost:3000/api/serial-numbers?status=generated&take=3" \
  -H "Authorization: Bearer $OPERATOR_TOKEN")

echo "序列号列表: $SN_LIST_JSON"

# 提取序列号数组
SN_ARRAY=$(echo $SN_LIST_JSON | \
  python3 -c "import sys,json; d=json.load(sys.stdin); print('[\"' + '\",\"'.join([s['serial_no'] for s in d['data']]) + '\"]')")

echo "序列号数组: $SN_ARRAY"

# 创建打印任务
PRINT_JOB_RESPONSE=$(curl -s -X POST http://localhost:3000/api/print-jobs \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $OPERATOR_TOKEN" \
  -d "{\"serial_numbers\": $SN_ARRAY}")

echo "打印任务响应: $PRINT_JOB_RESPONSE"

# 获取第一个打印任务ID
PRINT_JOB_ID=$(echo $PRINT_JOB_RESPONSE | \
  python3 -c "import sys,json; print(json.load(sys.stdin)['print_jobs'][0]['id'])")

echo "打印任务ID: $PRINT_JOB_ID"
```

**确认打印 (第一个打印任务)：**
```bash
curl -s -X POST "http://localhost:3000/api/print-jobs/$PRINT_JOB_ID/confirm" \
  -H "Authorization: Bearer $OPERATOR_TOKEN" | python3 -m json.tool
```

**验证状态变化：**
```bash
# 查看打印任务状态
curl -s "http://localhost:3000/api/print-jobs" \
  -H "Authorization: Bearer $OPERATOR_TOKEN" | python3 -m json.tool

# 查看序列号状态 (应该有 printed 状态)
curl -s "http://localhost:3000/api/serial-numbers?status=printed" \
  -H "Authorization: Bearer $OPERATOR_TOKEN" | python3 -m json.tool
```

### 步骤 7: 绑定产品

**获取一个已打印的序列号：**
```bash
PRINTED_SN=$(curl -s "http://localhost:3000/api/serial-numbers?status=printed&take=1" \
  -H "Authorization: Bearer $OPERATOR_TOKEN" | \
  python3 -c "import sys,json; d=json.load(sys.stdin); print(d['data'][0]['serial_no'] if d['data'] else '')")

echo "已打印序列号: $PRINTED_SN"
```

**绑定产品：**
```bash
curl -s -X POST http://localhost:3000/api/serial-numbers/bind \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $OPERATOR_TOKEN" \
  -d "{
    \"serial_no\": \"$PRINTED_SN\",
    \"product_model\": \"SMART-TV-55X-2026\"
  }" | python3 -m json.tool
```

**验证绑定结果：**
```bash
curl -s "http://localhost:3000/api/serial-numbers/$PRINTED_SN" \
  -H "Authorization: Bearer $OPERATOR_TOKEN" | python3 -m json.tool
```

### 步骤 8: 独立接口 - 查看生命周期历史

**这是新增的独立接口，返回完整的生命周期和扫码历史：**

```bash
curl -s "http://localhost:3000/api/serial-numbers/$PRINTED_SN/lifecycle" \
  -H "Authorization: Bearer $OPERATOR_TOKEN" | python3 -m json.tool
```

**预期响应示例：**
```json
{
  "serial_no": "PRD-XXXXXXXX-000001",
  "current_status": "bound",
  "product_model": "SMART-TV-55X-2026",
  "lifecycle": [
    {
      "event_type": "GENERATED",
      "status": "generated",
      "timestamp": "2026-05-02T...",
      "operator_name": null,
      "operator_role": null,
      "details": "根据规则 默认产品编码规则 生成序列号"
    },
    {
      "event_type": "PRINTED",
      "status": "printed",
      "timestamp": "2026-05-02T...",
      "operator_name": "生产操作员",
      "operator_role": "OPERATOR",
      "details": "打印确认完成"
    },
    {
      "event_type": "BOUND",
      "status": "bound",
      "timestamp": "2026-05-02T...",
      "operator_name": "生产操作员",
      "operator_role": "OPERATOR",
      "details": "绑定产品: SMART-TV-55X-2026"
    }
  ],
  "scan_history": [
    {
      "scan_type": "internal",
      "source": "bind_product",
      "result": "绑定产品: SMART-TV-55X-2026",
      "scanned_at": "2026-05-02T..."
    }
  ]
}
```

### 步骤 9: 公开防伪查询 (无需 Token)

```bash
curl -s "http://localhost:3000/api/verify/$PRINTED_SN" | python3 -m json.tool
```

**预期响应：**
```json
{
  "valid": true,
  "status": "bound",
  "product_model": "SMART-TV-55X-2026",
  "scan_count": 1,
  "first_scan_at": "2026-05-02T...",
  "lifecycle": [
    { "status": "generated", "timestamp": "..." },
    { "status": "printed", "timestamp": "..." },
    { "status": "bound", "timestamp": "..." }
  ]
}
```

### 步骤 10: 查询无效序列号

```bash
curl -s "http://localhost:3000/api/verify/INVALID-SERIAL-123456" | python3 -m json.tool
```

**预期响应：**
```json
{
  "valid": false,
  "status": "invalid",
  "product_model": null,
  "scan_count": 0,
  "first_scan_at": null,
  "lifecycle": []
}
```

### 步骤 11: 尝试重复绑定 (应该失败)

**验证状态机规则：已 bound 不能再 bound**

```bash
curl -s -X POST http://localhost:3000/api/serial-numbers/bind \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $OPERATOR_TOKEN" \
  -d "{
    \"serial_no\": \"$PRINTED_SN\",
    \"product_model\": \"ANOTHER-MODEL\"
  }" | python3 -m json.tool
```

**预期响应 (400)：**
```json
{
  "error": "该序列号已绑定产品"
}
```

### 步骤 12: 内部扫码记录

```bash
curl -s -X POST http://localhost:3000/api/scan/internal \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $OPERATOR_TOKEN" \
  -d "{
    \"serial_no\": \"$PRINTED_SN\",
    \"source\": \"production_line_01\",
    \"note\": \"生产线扫码核验 - 品质检查\"
  }" | python3 -m json.tool
```

### 步骤 13: 查看审计日志

```bash
curl -s "http://localhost:3000/api/audit-logs?take=20" \
  -H "Authorization: Bearer $AFTER_SALES_TOKEN" | python3 -m json.tool
```

---

## 核心业务闭环验证表

| 场景 | 操作 | 预期结果 |
|------|------|----------|
| 管理员生成序列号 | POST /serial-numbers/generate | 成功，10个唯一序列号 |
| 状态机校验 - 未打印绑定 | 未 printed 直接调用 bind | 失败，400 错误 |
| 创建打印任务 | POST /print-jobs | 成功，状态 pending |
| 确认打印 | POST /print-jobs/:id/confirm | 成功，状态变为 printed |
| 打印后绑定产品 | POST /serial-numbers/bind | 成功，状态变为 bound |
| 独立生命周期查询 | GET /serial-numbers/:sn/lifecycle | 返回完整历史 + 扫码记录 |
| 公开防伪查询 | GET /verify/:sn | 返回生命周期历史 |
| 无效序列号查询 | GET /verify/INVALID | 返回 valid: false |
| 重复绑定 | 已 bound 再调用 bind | 失败，400 错误 |
| 审计日志 | GET /audit-logs | 所有操作可追溯 |

---

## 验证命令

```bash
# 验证服务健康状态
curl http://127.0.0.1:18055/api/health

# 验证容器内 git 状态
docker exec docker-question-055 git status --short
```

---

## 环境变量

| 变量名 | 说明 | 默认值 |
|--------|------|--------|
| DATABASE_URL | PostgreSQL 连接串 | postgresql://postgres:postgres@localhost:5432/serial_system?schema=public |
| JWT_SECRET | JWT 签名密钥 (至少32字符) | serial-system-super-secret-jwt-key-min-32-characters |
| NODE_ENV | 运行环境 | development |
| PORT | 服务端口 | 3000 |
| POSTGRES_USER | PostgreSQL 用户名 | postgres |
| POSTGRES_PASSWORD | PostgreSQL 密码 | postgres |
| POSTGRES_DB | PostgreSQL 数据库名 | serial_system |

---

## 注意事项

1. **生产环境**：请修改 `JWT_SECRET`、数据库密码和 `entrypoint.sh` 中的硬编码密码
2. **JWT**：Token 有效期 24 小时
3. **批量生成**：单次最大 1000 个，使用数据库事务 + 唯一约束 + 重试机制保证不重复
4. **状态机**：严格的状态流转校验，确保业务合规
5. **Mock 打印**：`print_jobs` 表仅记录状态，不连接真实打印机
