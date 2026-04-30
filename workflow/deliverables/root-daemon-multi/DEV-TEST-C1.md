# DEV-TEST-C1: DB Schema 扩展 - risk_hint 列

## 修改内容

**目标文件**: `src/db.ts`

在 `runMigrations()` 函数中，继 `executed_at` migration 之后新增了 `risk_hint TEXT` 列的幂等 migration。

**改动代码**:

```typescript
if (!cols.includes('risk_hint')) {
  db.exec("ALTER TABLE tasks ADD COLUMN risk_hint TEXT");
}
```

遵循了已有的 migration 模式：`PRAGMA table_info(tasks)` → 检查列名 → 不存在才 ALTER。

## 自验证结果

### 1. 编译（npm run build）

✅ **零错误通过**

### 2. 幂等性验证

使用 better-sqlite3 在内存 DB 中模拟：

- **首次执行**: column added ✅
- **二次执行**: column already exists (idempotent) ✅
- **重复执行不报错**: 通过 ✅

### 3. 数据完整性验证

在添加 `risk_hint` 列后：

- 插入测试数据 ✅
- 写入 `risk_hint` 值 ✅
- 读取验证 ✅ （`{"task_id":"t1","risk_hint":"high"}`）
- 现有列数据不受影响 ✅

### 4. 单元测试

```
 ✓  42 tests passed (7 test files)
```

✅ **全部 42 个现有测试通过，无回归**

## 结论

| 检查项 | 结果 |
|--------|------|
| 编译 | ✅ 零错误 |
| 幂等性 | ✅ 重复执行不报错 |
| 数据完整性 | ✅ 现有数据不受影响 |
| 单元测试 | ✅ 42/42 通过 |
| Commit | ✅ `93febc0` pushed to `origin/master` |

**自验证通过。**
