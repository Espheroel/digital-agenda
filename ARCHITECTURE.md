# Dijital Ajanda ve Proje Takip — Mimari Tasarım

3-4 kişilik bir ekip için sıfır harici çalışma zamanı bağımlılığı (Node.js v22.5+ / v26 yerleşik modülleri) ile geliştirilmiş, **backend-only Google Drive API v3** entegreli ortak ajanda ve proje takip uygulaması.

## 1. Sistem Mimarisi ve Güvenlik Sınırı

```mermaid
flowchart LR
    subgraph Client["Tarayıcı (src/ui — Modüler ES SPA)"]
        UI["Projeler · Fikir Havuzu · Görev/Ajanda · Drive Paneli"]
        SSEClient["EventSource (/api/events/stream)"]
    end

    subgraph Server["Node.js Backend (src/server)"]
        HTTP["HTTP Router & Multipart Parser"]
        Hub["SSE Realtime Hub"]
        Config["src/config/env.js (Secret İzolasyonu)"]
    end

    subgraph Core["Veri & Yetki Katmanı (src/auth-db)"]
        Auth["scrypt + HttpOnly Oturum Çerezi"]
        DB["SQLite (node:sqlite, WAL, FK)"]
        Logs["activity_logs Tablosu"]
    end

    subgraph Drive["Google Drive Servis Katmanı (src/drive-service)"]
        Quota["RateLimiter · Backoff Retry · TTL Cache"]
        Naming["Versiyonlu Dosya Adlandırma (_v1, _v2…)"]
        SA["OAuth 2.0 Client + Refresh / Session Token (Sadece Backend)"]
        LiveClient["Google Drive API v3 Client"]
        MockClient["Yerel Mock Drive Client"]
    end

    UI -->|Cookie / JSON / Multipart| HTTP
    SSEClient <---|Canlı Güncellemeler| Hub
    HTTP --> Auth
    HTTP --> DB
    HTTP --> Quota
    Quota --> Naming
    Quota --> LiveClient
    Quota --> MockClient
    LiveClient --> SA
    SA -->|OAuth2 Bearer| GDrive["Google Drive API v3 / Shared Drives"]
    Quota -->|Her İşlem ve Hata| Logs
    HTTP -->|Mutasyon Kaydı| Logs
    HTTP --> Hub
```

### Güvenlik İlkeleri
- `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REFRESH_TOKEN`, OAuth `access_token` ve `SESSION_SECRET` değerleri **hiçbir koşulda** frontend'e, API yanıtlarına veya `activity_logs` metadata alanına yazılmaz. (`iam.disableServiceAccountKeyCreation` nedeniyle Service Account JSON key kullanılmaz.)
- `/api/drive/status` yalnızca güvenli özet bilgisi (`mode`, `authType`, `configured`, `clientIdMasked`, kota metrikleri) döner.
- Tüm mutasyon ve Drive işlemleri oturum doğrulaması (`HttpOnly; SameSite=Lax` çerez) gerektirir.
- `drive_folder_id` ve `fileId` parametreleri Google Drive sorgu enjeksiyonunu önlemek için `validateDriveId()` ile doğrulanır (`/^[a-zA-Z0-9_-]{3,128}$/`).
- UI tarafında kullanıcıdan gelen tüm metinler `escapeHtml()` ile temizlenerek XSS riskine karşı korunur.

## 2. Dosya Ağacı

```text
dijital-ajanda-proje-takip/
├── .env.example                       # Gruplanmış ortam değişkenleri şablonu
├── .gitignore
├── ARCHITECTURE.md                    # Mimari tasarım dokümanı
├── README.md                          # Kurulum ve kullanım rehberi
├── package.json                       # Sıfır dış bağımlılıklı ESM paket tanımı
├── src/
│   ├── config/
│   │   └── env.js                     # .env yükleyici, tip dönüşümü, getPublicConfig()
│   ├── auth-db/
│   │   ├── index.js                   # Katman bileştirici (db, auth, repositories)
│   │   ├── db.js                      # node:sqlite bağlantısı (WAL + FK + busy_timeout)
│   │   ├── schema.js                  # Tablo şemaları, indeksler ve durum sabitleri
│   │   ├── auth.js                    # scrypt şifreleme, SHA-256 oturum belirteci, çerez yardımcıları
│   │   ├── seed.js                    # 4 ekip üyesi, 3 proje, fikirler, görevler ve örnek loglar
│   │   └── repositories/
│   │       ├── projectsRepo.js        # Proje CRUD + sayaç agregasyonu + updated_at
│   │       ├── ideasRepo.js           # Fikir CRUD + durum + yorumlar
│   │       ├── tasksRepo.js           # Görev CRUD + ajanda filtreleme/sıralama
│   │       └── activityLogsRepo.js    # Değişmez işlem günlüğü (activity_logs)
│   ├── drive-service/
│   │   ├── index.js                   # Orkestratör (doğrulama, kota, cache, activity_logs, SSE)
│   │   ├── errors.js                  # DriveError, DRIVE_ERROR_CODES, Google hata sınıflandırma
│   │   ├── quota.js                   # RateLimiter, withDriveRetry (backoff+jitter), FolderListCache
│   │   ├── naming.js                  # Türkçe slug + _v1/_v2 versiyonlu isim kuralı
│   │   ├── auth.js                    # RS256 Service Account JWT + OAuth2 token cache
│   │   ├── googleDriveClient.js       # Gerçek Drive API v3 (list/metadata/upload/update/download)
│   │   └── mockDriveClient.js         # Yerel disk tabanlı simülasyon sürücüsü
│   ├── server/
│   │   ├── index.js                   # Giriş noktası, seed, graceful shutdown
│   │   ├── app.js                     # Route bağlantıları, /api/health, /api/events/stream, static UI
│   │   ├── realtime.js                # SSE bağlantı havuzu ve heartbeat
│   │   ├── httpUtils.js               # JSON/multipart gövde okuma, yanıt ve statik dosya servisi
│   │   └── routes/
│   │       ├── authRoutes.js          # /api/auth/* ve /api/team
│   │       ├── projectRoutes.js       # /api/projects ve /api/projects/:id
│   │       ├── ideaRoutes.js          # /api/projects/:id/ideas, /api/ideas/:id, /comments
│   │       ├── taskRoutes.js          # /api/tasks, /api/projects/:id/tasks, /api/tasks/:id
│   │       ├── driveRoutes.js         # /api/drive/status ve /api/projects/:id/drive/*
│   │       └── activityRoutes.js      # /api/activity-logs
│   └── ui/
│       ├── index.html
│       ├── styles/
│       │   └── main.css
│       └── js/
│           ├── app.js                 # Uygulama kabuğu, navigasyon, bildirimler, SSE koordinasyonu
│           ├── api.js                 # Fetch ve multipart yükleme istemcisi
│           ├── state.js               # İstemci durum yönetimi
│           ├── realtime.js            # EventSource yönetimi ve canlı durum göstergesi
│           ├── utils.js               # Tarih/boyut formatlayıcılar, rozetler, escapeHtml, versiyon önizleme
│           └── views/
│               ├── authView.js        # Giriş / kayıt ve demo hızlı doldurma
│               ├── projectsView.js    # Proje listesi, filtreleme ve yeni proje modalı
│               ├── projectDetailView.js # Proje detayı (Fikirler · Görevler · Drive · Loglar)
│               ├── agendaView.js      # Tüm projeler çapında kronolojik ajanda
│               └── activityView.js    # Genel activity_logs + Drive kota/sağlık ekranı
└── tests/
    ├── drive-naming.test.js           # Dosya versiyonlama birim testleri
    ├── drive-quota-errors.test.js     # Hata sınıflandırma, retry ve rate limit testleri
    └── api-integration.test.js        # Uçtan uca API, SSE, Drive ve güvenlik testleri
```

## 3. Veritabanı Şeması (SQLite)

| Tablo | Amaç | Temel Alanlar |
|---|---|---|
| `users` | Ekip üyeleri | `id`, `name`, `email` (UNIQUE), `role`, `avatar_color`, `password_hash`, `created_at` |
| `sessions` | Sunucu taraflı oturumlar | `token_hash` (PK), `user_id` (FK), `expires_at`, `created_at` |
| `projects` | Projeler | `id`, `name`, `status`, `description`, `drive_folder_id`, `created_by`, `created_at`, `updated_at` |
| `ideas` | Ortak fikir havuzu | `id`, `project_id` (FK), `title`, `description`, `status` (`DEGERLENDIRILECEK`/`ONAYLANDI`/`ARSIV`), `tags_json`, `author_id`, `created_at`, `updated_at` |
| `idea_comments` | Fikir yorumları | `id`, `idea_id` (FK), `author_id` (FK), `body`, `created_at` |
| `tasks` | Görev ve ajanda | `id`, `project_id` (FK), `title`, `description`, `status` (`YAPILACAK`/`DEVAM_EDIYOR`/`TAMAMLANDI`), `priority`, `assignee_id`, `due_date`, `created_by`, `created_at`, `updated_at` |
| `activity_logs` | İşlem & Drive günlüğü | `id`, `project_id`, `actor_id`, `actor_name`, `action`, `entity_type`, `entity_id`, `summary`, `metadata_json`, `created_at` |

## 4. Dosya Versiyonlama ve İsim Kuralı

- **Yeni yükleme:** Türkçe karakterler ASCII'ye çevrilir, güvenli slug oluşturulur ve `_v1` soneki eklenir:
  - Örnek: `Q2 Pazarlama Planı.pdf` → `q2-pazarlama-plani_v1.pdf`
- **Mevcut dosyayı güncelleme:**
  - `in_place_version` (varsayılan): Mevcut Drive dosya ID'si korunarak içerik güncellenir ve isim versiyon numarası artırılır (`rapor_v1.pdf` → `rapor_v2.pdf`, versiyonsuz `rapor.pdf` → `rapor_v2.pdf`).
  - `new_version_copy`: Eski dosya korunur; aynı klasörde bir sonraki versiyon numarasıyla yeni dosya oluşturulur (`rapor_v2.pdf` → `rapor_v3.pdf`).

## 5. Google Drive Hata ve Kota Yönetimi

| HTTP / Google Nedeni | Uygulama Kodu | Yeniden Deneme | Davranış |
|---|---|---|---|
| `401` / token hatası | `DRIVE_AUTH_FAILED` | Hayır | Kimlik doğrulama uyarısı döner |
| `403 insufficientFilePermissions` | `DRIVE_PERMISSION_DENIED` | Hayır | Klasörün `client_email` ile paylaşılmasını hatırlatır |
| `403 storageQuotaExceeded` | `DRIVE_STORAGE_QUOTA_EXCEEDED` | Hayır | Service Account kota sınırı / Shared Drive yönlendirmesi |
| `403 dailyLimitExceeded` | `DRIVE_DAILY_QUOTA_EXCEEDED` | Hayır | Günlük kota dolumu bildirimi |
| `403 rateLimitExceeded` / `429` | `DRIVE_RATE_LIMITED` | Evet (`Retry-After` / backoff+jitter) | Kullanıcıya sade kota uyarısı |
| `404` | `DRIVE_FOLDER_NOT_FOUND` / `DRIVE_FILE_NOT_FOUND` | Hayır | ID kontrolü önerisi |
| `500`, `502`, `503`, `504` | `DRIVE_UPSTREAM_UNAVAILABLE` | Evet (backoff+jitter) | Geçici Drive kesintisi bildirimi |

Tüm Drive çağrıları ayrıca:
1. Backend `RateLimiter` (dakika başı limit) katmanından geçer.
2. Listeleme yanıtları `DRIVE_LIST_CACHE_TTL_MS` boyunca bellekte önbelleğe alınır ve her yükleme/güncelleme sonrası ilgili klasör için geçersiz kılınır.
3. Başarılı veya hatalı her işlem `activity_logs` tablosuna (`DRIVE_FILES_LISTED`, `DRIVE_FILE_UPLOADED`, `DRIVE_FILE_UPDATED`, `DRIVE_FILE_DOWNLOADED`, `DRIVE_API_ERROR`) kaydedilir.

## 6. Gerçek Zamanlı Olay Sözleşmesi (SSE)

`GET /api/events/stream` uç noktası ekip sekmelerine aşağıdaki olayları yayınlar:
- `connected`: İlk bağlantı onayı
- `project:created` / `project:updated` / `project:deleted`
- `idea:created` / `idea:updated` / `idea:deleted` / `idea:commented`
- `task:created` / `task:updated` / `task:deleted`
- `drive:file_uploaded` / `drive:file_updated`
- `activity:logged`
