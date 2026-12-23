import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config/env.js';
import { createAuthDb } from './index.js';

function offsetDate(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function seedDatabase(authDb) {
  const { auth, projects, ideas, tasks, activityLogs } = authDb;

  const teamSpecs = [
    {
      id: 'usr_ayse',
      name: 'Ayşe Yılmaz',
      email: 'ayse@ekip.local',
      role: 'Proje Lideri',
      avatarColor: '#2563eb',
      password: 'ekip1234',
    },
    {
      id: 'usr_mehmet',
      name: 'Mehmet Demir',
      email: 'mehmet@ekip.local',
      role: 'Backend Geliştirici',
      avatarColor: '#0d9488',
      password: 'ekip1234',
    },
    {
      id: 'usr_zeynep',
      name: 'Zeynep Kaya',
      email: 'zeynep@ekip.local',
      role: 'Ürün Tasarımcısı',
      avatarColor: '#7c3aed',
      password: 'ekip1234',
    },
    {
      id: 'usr_can',
      name: 'Can Öztürk',
      email: 'can@ekip.local',
      role: 'Pazarlama & İçerik',
      avatarColor: '#d97706',
      password: 'ekip1234',
    },
  ];

  const users = [];
  for (const spec of teamSpecs) {
    users.push(await auth.ensureUserSeed(spec));
  }
  const [ayse, mehmet, zeynep, can] = users;

  const existingProjects = await projects.list();
  if (existingProjects.length > 0) {
    return { seeded: false, usersCount: users.length };
  }

  const p1 = await projects.create({
    id: 'prj_web_yenileme',
    name: 'Kurumsal Web Yenileme',
    status: 'active',
    description:
      'Mevcut kurumsal sitenin yeni tasarım sistemine taşınması, SEO iyileştirmeleri ve içerik migrasyonu.',
    driveFolderId: 'mock-folder-web-yenileme',
    createdBy: ayse.id,
  });

  const p2 = await projects.create({
    id: 'prj_pazarlama_q2',
    name: 'Q2 Dijital Kampanya & İçerik',
    status: 'active',
    description:
      'Sosyal medya içerik takvimi, ürün lansmanı görselleri ve performans reklam raporları.',
    driveFolderId: 'mock-folder-pazarlama-q2',
    createdBy: can.id,
  });

  const p3 = await projects.create({
    id: 'prj_mobil_mvp',
    name: 'Mobil Uygulama MVP',
    status: 'idea',
    description:
      'Müşteri bildirimleri ve hızlı sipariş akışını kapsayan ilk mobil sürümün teknik ve ürün hazırlıkları.',
    driveFolderId: 'mock-folder-mobil-mvp',
    createdBy: mehmet.id,
  });

  const idea1 = await ideas.create({
    id: 'ide_hero_video',
    projectId: p1.id,
    title: 'Ana sayfada etkileşimli ürün turu',
    content:
      'Ağır video yerine hafif SVG + mikro animasyonlarla 15 saniyelik etkileşimli tur hazırlayalım.',
    status: 'approved',
    tags: ['tasarım', 'performans'],
    authorId: zeynep.id,
    authorName: zeynep.name,
  });
  await ideas.addComment({
    ideaId: idea1.id,
    authorId: mehmet.id,
    body: 'Sayfa açılış hızını korumak açısından harika karar, Lighthouse skorunu bozmaz.',
  });
  await ideas.addComment({
    ideaId: idea1.id,
    authorId: ayse.id,
    body: 'Onayladım. Hafta sonuna kadar ilk wireframe taslağını Drive klasörüne ekleyelim.',
  });

  const idea2 = await ideas.create({
    id: 'ide_dark_mode',
    projectId: p1.id,
    title: 'Otomatik koyu tema desteği',
    content: 'Sistem tercihine göre CSS custom properties üzerinden karanlık tema geçişi.',
    status: 'review',
    tags: ['ui', 'erişilebilirlik'],
    authorId: mehmet.id,
    authorName: mehmet.name,
  });
  await ideas.addComment({
    ideaId: idea2.id,
    authorId: zeynep.id,
    body: 'İlk sürüm sonrası faz 2 olarak değerlendirmek daha sağlıklı olabilir.',
  });

  await ideas.create({
    id: 'ide_newsletter_bar',
    projectId: p2.id,
    title: 'Blog içi mikro bülten kayıt bandı',
    content: 'Makale okuma %60 seviyesine ulaştığında sade bir tek satırlık kayıt alanı gösterelim.',
    status: 'review',
    tags: ['büyüme', 'içerik'],
    authorId: can.id,
    authorName: can.name,
  });

  await ideas.create({
    id: 'ide_old_banner',
    projectId: p2.id,
    title: 'Kış indirimi pop-up kampanyası',
    content: 'Geçen döneme ait kampanya kurgusu; yeni sezonda kullanılmayacak.',
    status: 'archive',
    tags: ['arşiv'],
    authorId: can.id,
    authorName: can.name,
  });

  await ideas.create({
    id: 'ide_push_digest',
    projectId: p3.id,
    title: 'Günlük özet bildirim modu',
    content: 'Kullanıcıları yormamak için tek tek bildirim yerine günde bir özet seçeneği.',
    status: 'approved',
    tags: ['ürün', 'ux'],
    authorId: ayse.id,
    authorName: ayse.name,
  });

  await tasks.create({
    projectId: p1.id,
    title: 'Ana sayfa wireframe revizyonunu tamamla',
    description: 'Mobil kırılımları ve ürün turu bölümünü Figma çıktısına göre güncelle.',
    status: 'doing',
    priority: 'YUKSEK',
    assignee: zeynep.name,
    assigneeId: zeynep.id,
    dueDate: offsetDate(0),
    createdBy: ayse.id,
  });
  await tasks.create({
    projectId: p1.id,
    title: 'Eski URL yönlendirme (301) listesini çıkar',
    description: 'SEO kaybı olmaması için mevcut sitemap ile yeni rotaları eşleştir.',
    status: 'todo',
    priority: 'YUKSEK',
    assignee: mehmet.name,
    assigneeId: mehmet.id,
    dueDate: offsetDate(-2),
    createdBy: ayse.id,
  });
  await tasks.create({
    projectId: p1.id,
    title: 'Renk ve tipografi tokenlarını onayla',
    description: 'Design system belgesinin son halini Drive klasörüne yükle.',
    status: 'done',
    priority: 'ORTA',
    assignee: zeynep.name,
    assigneeId: zeynep.id,
    dueDate: offsetDate(-4),
    createdBy: zeynep.id,
  });
  await tasks.create({
    projectId: p2.id,
    title: 'Lansman blog serisi için 3 başlık taslağı yaz',
    description: 'Hedef anahtar kelimelere göre içerik brieflerini hazırla.',
    status: 'todo',
    priority: 'ORTA',
    assignee: can.name,
    assigneeId: can.id,
    dueDate: offsetDate(2),
    createdBy: can.id,
  });
  await tasks.create({
    projectId: p2.id,
    title: 'Q2 reklam bütçe tablosunu güncelle',
    description: 'Kanal bazlı CPM/CPC tahminlerini revize edip yeni versiyon olarak yükle.',
    status: 'doing',
    priority: 'ORTA',
    assignee: ayse.name,
    assigneeId: ayse.id,
    dueDate: offsetDate(5),
    createdBy: ayse.id,
  });
  await tasks.create({
    projectId: p3.id,
    title: 'Push bildirim servis sağlayıcısını karşılaştır',
    description: 'FCM ve OneSignal maliyet/kota farklarını özetle.',
    status: 'todo',
    priority: 'DUSUK',
    assignee: mehmet.name,
    assigneeId: mehmet.id,
    dueDate: offsetDate(10),
    createdBy: ayse.id,
  });

  await activityLogs.record({
    projectId: p1.id,
    actorId: ayse.id,
    actorName: ayse.name,
    action: 'project_create',
    entityType: 'project',
    entityId: p1.id,
    summary: `"${p1.name}" projesi oluşturuldu.`,
    meta: { driveFolderId: p1.drive_folder_id },
  });
  await activityLogs.record({
    projectId: p1.id,
    actorId: zeynep.id,
    actorName: zeynep.name,
    action: 'idea_create',
    entityType: 'idea',
    entityId: idea1.id,
    summary: `"${idea1.title}" fikri eklendi.`,
    meta: { ideaId: idea1.id, status: idea1.status },
  });
  await activityLogs.record({
    projectId: p1.id,
    actorId: ayse.id,
    actorName: ayse.name,
    action: 'idea_update',
    entityType: 'idea',
    entityId: idea1.id,
    summary: `"${idea1.title}" fikrinin durumu Onaylandı olarak güncellendi.`,
    meta: { from: 'review', to: 'approved' },
  });
  await activityLogs.record({
    projectId: p2.id,
    actorId: can.id,
    actorName: can.name,
    action: 'project_create',
    entityType: 'project',
    entityId: p2.id,
    summary: `"${p2.name}" projesi oluşturuldu.`,
    meta: { driveFolderId: p2.drive_folder_id },
  });

  return { seeded: true, usersCount: users.length };
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const config = loadConfig();
  const authDb = createAuthDb(config);
  await authDb.init();
  const result = await seedDatabase(authDb);
  console.log(
    result.seeded
      ? `Demo veriler başarıyla yüklendi (${result.usersCount} kullanıcı).`
      : `Veritabanında zaten proje var, demo veri yükleme atlandı.`
  );
  authDb.close();
}
