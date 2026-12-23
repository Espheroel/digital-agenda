# Dijital Ajanda ve Proje Takip

3-4 kişilik bir ekip için **backend-only Google Drive API v3** entegreli, gerçek zamanlı (SSE) proje takip, ortak fikir havuzu ve ajanda web uygulaması.

Mimari detaylar ve güvenlik sınırları için [ARCHITECTURE.md](./ARCHITECTURE.md) dosyasına bakın.

## Özellikler

- **Projeler:** Liste görünümü, durum filtresi, arama, düzenlenebilir proje detayı (`status`, `description`, `drive_folder_id`, `updated_at`).
- **Ortak Fikir Havuzu:** Projeye özel fikir ekleme, ekip içi **gerçek zamanlı** (SSE) senkronizasyon, yorum ekleme ve durum güncelleme (`Değerlendirilecek` / `Onaylandı` / `Arşiv`).
- **Görev / Ajanda:** Proje içi Kanban (`Yapılacak` / `Devam Ediyor` / `Tamamlandı` + teslim tarihi) ve tüm projeler çapında kronolojik ajanda (`Geciken`, `Bugün`, `Bu Hafta`, `Yaklaşan`, `Tarihsiz`).
- **Backend-Only Google Drive Entegrasyonu:**
  - Klasördeki dosyaları listeleme (TTL önbellekli)
  - Yeni dosya yükleme (`<slug>_v1.<ext>` isimlendirme kuralı)
  - Mevcut dosyayı güncelleme (aynı dosya üzerinde `_v2` artışı veya yeni versiyon kopyası)
  - Dosya indirme proxy'si
  - Her işlemin ve hatanın `activity_logs` tablosuna kaydı
- **Hata & Kota Yönetimi:** Dakika başı hız sınırı, üstel geri çekilme (exponential backoff + jitter), `Retry-After` desteği ve anlaşılır Türkçe hata mesajları.

## Gereksinimler

- **Node.js `>= 22.5.0`** (yerleşik `node:sqlite` desteği nedeniyle; harici `npm install` gerekmez).

## Hızlı Başlangıç (Mock Drive Modu)

1. İsterseniz `.env.example` dosyasını `.env` olarak kopyalayın (varsayılan `DRIVE_MODE=mock` ile `.env` olmadan da doğrudan çalışır):
   ```powershell
   Copy-Item .env.example .env
   ```
2. Uygulamayı başlatın:
   ```powershell
   npm start
   ```
3. Tarayıcıda açın: `http://127.0.0.1:3000`

### Demo Ekip Hesapları (`SEED_DEMO_DATA=true`)

Tüm demo hesaplarının şifresi: **`ekip1234`**

| İsim | E-posta | Rol |
|---|---|---|
| Ayşe Yılmaz | `ayse@ekip.local` | Proje Lideri |
| Mehmet Demir | `mehmet@ekip.local` | Backend Geliştirici |
| Zeynep Kaya | `zeynep@ekip.local` | Ürün Tasarımcısı |
| Can Öztürk | `can@ekip.local` | Pazarlama & İçerik |

## Gerçek Google Drive API Moduna Geçiş (`DRIVE_MODE=live` — OAuth 2.0)

Google Cloud organizasyonlarında `iam.disableServiceAccountKeyCreation` politikası aktif olabildiği için uygulama **Service Account JSON key yerine OAuth 2.0** (Client ID + Client Secret + Refresh Token veya sunucu taraflı kullanıcı oturum `access_token`) kullanır.

1. Google Cloud Console'da bir proje oluşturun ve **Google Drive API**'yi etkinleştirin.
2. **APIs & Services → OAuth consent screen** ekranını yapılandırın (External ise test kullanıcılarını ekleyin) ve `https://www.googleapis.com/auth/drive` kapsamını tanımlayın.
3. **APIs & Services → Credentials → Create Credentials → OAuth client ID** altında **Web application** oluşturun.
4. **Authorized redirect URIs** listesine yerel için `http://127.0.0.1:3000/api/auth/callback` (canlı Vercel yayını için `https://<PROJE-DOMAIN>.vercel.app/api/auth/callback`) adresini ekleyin.
5. `.env.local` (veya Vercel Environment Variables) dosyasını güncelleyin:
   ```env
   DRIVE_MODE=live
   GOOGLE_CLIENT_ID=<client-id>.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=<client-secret>
   GOOGLE_REFRESH_TOKEN=<refresh-token>
   GOOGLE_REDIRECT_URI=http://127.0.0.1:3000/api/auth/callback
   DRIVE_ROOT_FOLDER_ID=<kok-klasor-id>
   GOOGLE_DRIVE_SUPPORTS_ALL_DRIVES=true
   ```
   *(İsterseniz `GOOGLE_REFRESH_TOKEN` alanını boş bırakıp `/api/auth/login` üzerinden OAuth 2.0 ile bağlanabilirsiniz.)*
6. Hedef proje klasörlerini OAuth 2.0 ile bağlanan Google hesabıyla **Düzenleyici (Editor)** olarak paylaşın ve klasör URL'sindeki ID değerini projenin `drive_folder_id` alanına girin.

> **Güvenlik Notu:** `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REFRESH_TOKEN` ve `access_token` değerleri **yalnızca backend** üzerinde tutulur; hiçbir API yanıtına, `activity_logs` tablosuna veya frontend'e gönderilmez.

## Testleri Çalıştırma

```powershell
npm test
```

## Temel API Uç Noktaları

| Yöntem | Yol | Açıklama |
|---|---|---|
| `GET` | `/api/health` | Sistem ve veritabanı sağlık kontrolü |
| `GET` | `/api/events/stream` | Gerçek zamanlı SSE olay akışı |
| `POST` | `/api/auth/login` · `/register` · `/logout` | Oturum yönetimi |
| `GET` | `/api/auth/me` · `/api/team` | Aktif kullanıcı ve ekip listesi |
| `GET/POST` | `/api/projects` | Proje listesi ve yeni proje oluşturma |
| `GET/PATCH/DELETE` | `/api/projects/:id` | Proje detayı, güncelleme ve silme |
| `GET/POST` | `/api/projects/:id/ideas` | Proje fikirleri |
| `PATCH/DELETE` | `/api/ideas/:ideaId` | Fikir durum/içerik güncelleme veya silme |
| `POST` | `/api/ideas/:ideaId/comments` | Fikre yorum ekleme |
| `GET/POST` | `/api/tasks` · `/api/projects/:id/tasks` | Ajanda / görev listesi ve oluşturma |
| `PATCH/DELETE` | `/api/tasks/:taskId` | Görev güncelleme veya silme |
| `GET` | `/api/drive/status` | Güvenli Drive mod/kota özeti (secrets içermez) |
| `GET/POST` | `/api/projects/:id/drive/files` | Drive dosya listeleme ve yeni dosya yükleme (`multipart/form-data`) |
| `POST` | `/api/projects/:id/drive/files/:fileId/update` | Mevcut dosyayı yeni versiyon kuralıyla güncelleme |
| `GET` | `/api/projects/:id/drive/files/:fileId/download` | Backend üzerinden güvenli dosya indirme |
| `GET` | `/api/activity-logs` | Uygulama ve Drive işlem geçmişi |
