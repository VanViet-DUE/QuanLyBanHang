import 'dotenv/config';
import pg from 'pg';
import { PostgresRepository } from './postgres.js';

const { Pool } = pg;

async function main() {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl || !databaseUrl.startsWith('postgres')) {
    console.error('❌ Chưa cấu hình DATABASE_URL hợp lệ trong file .env');
    console.error(
      '   Hãy dán chuỗi kết nối từ Neon Console vào file .env:\n   DATABASE_URL=postgresql://user:pass@ep-xxx.aws.neon.tech/neondb?sslmode=require',
    );
    process.exit(1);
  }

  console.log('🔄 Đang kết nối tới Neon PostgreSQL...');
  const repo = new PostgresRepository(databaseUrl);
  await repo.init();
  console.log('✅ Đã tạo đầy đủ các bảng và chỉ mục trên Neon PostgreSQL.');

  const shouldSeed = process.argv.includes('--seed');
  if (shouldSeed) {
    const seeded = await repo.seedDemoDataIfEmpty();
    if (seeded) {
      console.log('✅ Đã nạp sẵn dữ liệu mẫu lên Neon (sản phẩm, lô FIFO, hóa đơn).');
    } else {
      console.log('ℹ️ Cơ sở dữ liệu Neon đã có sẵn sản phẩm nên bỏ qua bước nạp dữ liệu mẫu.');
    }
  }

  // Print table verification summary
  const isLocal = databaseUrl.includes('localhost') || databaseUrl.includes('127.0.0.1');
  const pool = new Pool({
    connectionString: databaseUrl,
    ssl: isLocal ? false : { rejectUnauthorized: false },
  });
  try {
    const tablesRes = await pool.query(`
      SELECT tablename
      FROM pg_tables
      WHERE schemaname = 'public'
      ORDER BY tablename
    `);
    console.log('\n📋 Danh sách bảng hiện có trên Neon:');
    for (const row of tablesRes.rows) {
      console.log(`   - ${row.tablename}`);
    }
  } finally {
    await pool.end();
  }

  process.exit(0);
}

main().catch((err) => {
  console.error('❌ Lỗi khi đẩy cơ sở dữ liệu lên Neon:', err instanceof Error ? err.message : err);
  process.exit(1);
});
