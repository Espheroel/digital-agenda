import { loadConfig } from '../config/env.js';
import { seedDatabase } from '../auth-db/seed.js';
import { createApp } from './app.js';

async function main() {
  const config = loadConfig();
  const app = createApp({ config });
  await app.authDb.init();

  if (config.seedDemoData) {
    const seedResult = await seedDatabase(app.authDb);
    if (seedResult.seeded) {
      console.log(`[seed] Örnek ekip ve proje verileri yüklendi (${seedResult.usersCount} kullanıcı).`);
    }
  }

  const address = await app.listen(config.port, config.host);
  const driveStatus = app.driveService.getStatus();
  const boundPort = typeof address === 'object' && address ? address.port : config.port;

  console.log('===============================================================');
  console.log(' Dijital Ajanda ve Proje Takip sunucusu hazır');
  console.log(` Adres         : http://${config.host}:${boundPort}`);
  console.log(` Drive Modu    : ${driveStatus.mode.toUpperCase()} | Auth: ${driveStatus.authType.toUpperCase()} (yapılandırıldı: ${driveStatus.configured ? 'evet' : 'hayır'})`);
  if (driveStatus.clientIdMasked) {
    console.log(` OAuth Client  : ${driveStatus.clientIdMasked}`);
  }
  console.log(` Kota Limiti   : ${driveStatus.quota.limitPerMinute} istek/dk | Önbellek: ${driveStatus.listCacheTtlMs}ms`);
  console.log('===============================================================');

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[server] ${signal} alındı, kapatılıyor...`);
    await app.close();
    process.exit(0);
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[server] Başlatma hatası:', err);
  process.exit(1);
});
