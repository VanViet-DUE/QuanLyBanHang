import type { DbRepository } from './interface.js';
import { LocalJsonRepository } from './local.js';
import { PostgresRepository } from './postgres.js';

let repository: DbRepository | null = null;
let initPromise: Promise<DbRepository> | null = null;

function sanitizeDatabaseUrl(raw?: string): string {
  if (!raw) return '';
  let val = raw.trim();
  // Handle accidental "psql '...'" paste from Neon console
  if (val.toLowerCase().startsWith('psql ')) {
    val = val.slice(5).trim();
  }
  if (
    (val.startsWith("'") && val.endsWith("'")) ||
    (val.startsWith('"') && val.endsWith('"'))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

export async function getDb(): Promise<DbRepository> {
  if (repository) return repository;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const databaseUrl = sanitizeDatabaseUrl(
      process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.NEON_DATABASE_URL,
    );

    if (databaseUrl && databaseUrl.startsWith('postgres')) {
      console.log('[DB] Đang kết nối cơ sở dữ liệu Neon PostgreSQL...');
      const pgRepo = new PostgresRepository(databaseUrl);
      await pgRepo.init();
      console.log('[DB] Kết nối Neon PostgreSQL thành công.');
      repository = pgRepo;
      return pgRepo;
    }

    if (process.env.VERCEL) {
      throw new Error(
        'Chưa cấu hình DATABASE_URL trên Vercel. Hãy vào Vercel Project → Settings → Environment Variables → thêm DATABASE_URL (chuỗi kết nối Neon) rồi bấm Redeploy.',
      );
    }

    console.log(
      '[DB] Chưa có DATABASE_URL trong .env — đang chạy chế độ dữ liệu nội bộ (Local).',
    );
    const localRepo = new LocalJsonRepository();
    await localRepo.init();
    await localRepo.seedDemoDataIfEmpty();
    repository = localRepo;
    return localRepo;
  })().catch((err) => {
    initPromise = null;
    throw err;
  });

  return initPromise;
}
