import type { DbRepository } from './interface.js';
import { LocalJsonRepository } from './local.js';
import { PostgresRepository } from './postgres.js';

let repository: DbRepository | null = null;

export async function getDb(): Promise<DbRepository> {
  if (repository) return repository;

  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl && databaseUrl.startsWith('postgres')) {
    console.log('[DB] Đang kết nối cơ sở dữ liệu Neon PostgreSQL...');
    const pgRepo = new PostgresRepository(databaseUrl);
    await pgRepo.init();
    console.log('[DB] Kết nối Neon PostgreSQL thành công và đã khởi tạo bảng dữ liệu.');
    repository = pgRepo;
    return repository;
  }

  console.log(
    '[DB] Chưa có DATABASE_URL trong .env — đang chạy chế độ dữ liệu nội bộ (Local). Thêm DATABASE_URL để lưu trực tiếp lên Neon PostgreSQL.',
  );
  const localRepo = new LocalJsonRepository();
  await localRepo.init();
  await localRepo.seedDemoDataIfEmpty();
  repository = localRepo;
  return repository;
}
