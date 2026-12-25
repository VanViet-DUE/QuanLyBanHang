import 'dotenv/config';
import { app } from './app.js';
import { getDb } from './db/index.js';

const PORT = Number(process.env.PORT || 3001);

async function start() {
  try {
    const db = await getDb();
    app.listen(PORT, '0.0.0.0', () => {
      console.log(
        `[Server] Sổ Bán Hàng API đang chạy tại http://localhost:${PORT} (DB: ${db.mode})`,
      );
    });
  } catch (err) {
    console.error('[Server] Không thể khởi động máy chủ:', err);
    process.exit(1);
  }
}

start();
