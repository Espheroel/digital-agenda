import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DRIVE_ERROR_CODES, DriveError } from './errors.js';
import { parseVersionedName } from './naming.js';

const DEMO_MOCK_FILES = {
  'mock-folder-web-yenileme': [
    {
      name: 'kurumsal-web-wireframe_v1.txt',
      mimeType: 'text/plain',
      description: 'Ana sayfa ve hizmetler bölümü ilk wireframe notları',
      content: 'Kurumsal Web Yenileme — Wireframe v1\n- Hero alanında etkileşimli ürün turu\n- Mobil uyumlu header ve hızlı erişim menüsü\n',
    },
    {
      name: 'seo-301-yonlendirme-taslagi_v1.csv',
      mimeType: 'text/csv',
      description: 'Eski URL yapısından yeni rotalara eşleştirme tablosu',
      content: 'eski_url,yeni_url,durum\n/hakkimizda.html,/hakkimizda,hazir\n/urunler/detay,/cozumler,kontrol\n',
    },
  ],
  'mock-folder-pazarlama-q2': [
    {
      name: 'q2-icerik-takvimi_v2.csv',
      mimeType: 'text/csv',
      description: 'Nisan–Haziran sosyal medya ve blog yayın planı',
      content: 'tarih,kanal,baslik,durum\n2026-04-06,Blog,Lansman Yazısı,taslak\n2026-04-12,LinkedIn,Ürün Turu Vaka Analizi,planlandi\n',
    },
  ],
  'mock-folder-mobil-mvp': [
    {
      name: 'mobil-mvp-gereksinimler_v1.md',
      mimeType: 'text/markdown',
      description: 'İlk sürüm ekran ve bildirim akışı gereksinimleri',
      content: '# Mobil MVP Gereksinimleri\n\n- Günlük özet push bildirimi\n- Hızlı sipariş tekrarlama akışı\n',
    },
  ],
};

function toPublicMockFile(entry, folderId) {
  const parsed = parseVersionedName(entry.name || '');
  const desc = entry.description || '';
  return {
    id: entry.id,
    name: entry.name,
    mimeType: entry.mimeType || 'application/octet-stream',
    size: Number(entry.size || 0),
    modifiedTime: entry.modifiedTime,
    createdTime: entry.createdTime,
    webViewLink: null,
    versionLabel: `v${parsed.versionNumber}`,
    versionNumber: parsed.versionNumber,
    revision: String(entry.revision || 1),
    description: desc,
    note: desc,
    parents: [folderId],
    driver: 'mock_local_drive',
  };
}

export function createMockDriveClient(driveConfig, { modeLabel = 'mock' } = {}) {
  const rootDir = driveConfig.mockStorageDir;

  function getFolderDir(folderId) {
    return path.join(rootDir, folderId);
  }

  function getManifestPath(folderId) {
    return path.join(getFolderDir(folderId), 'manifest.json');
  }

  function getBlobPath(folderId, fileId) {
    return path.join(getFolderDir(folderId), `${fileId}.bin`);
  }

  function readManifest(folderId) {
    const manifestPath = getManifestPath(folderId);
    if (!fs.existsSync(manifestPath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function writeManifest(folderId, entries) {
    const dir = getFolderDir(folderId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(getManifestPath(folderId), JSON.stringify(entries, null, 2), 'utf8');
  }

  function ensureDemoSeed(folderId) {
    if (!DEMO_MOCK_FILES[folderId]) return;
    if (fs.existsSync(getManifestPath(folderId))) return;

    const dir = getFolderDir(folderId);
    fs.mkdirSync(dir, { recursive: true });
    const now = new Date().toISOString();
    const entries = DEMO_MOCK_FILES[folderId].map((spec) => {
      const fileId = `mockfile_${crypto
        .createHash('sha1')
        .update(`${folderId}:${spec.name}`)
        .digest('hex')
        .slice(0, 12)}`;
      const buf = Buffer.from(spec.content, 'utf8');
      fs.writeFileSync(getBlobPath(folderId, fileId), buf);
      return {
        id: fileId,
        name: spec.name,
        mimeType: spec.mimeType,
        size: buf.length,
        description: spec.description,
        revision: 1,
        createdTime: now,
        modifiedTime: now,
      };
    });
    writeManifest(folderId, entries);
  }

  function locateFile(fileId) {
    if (!fs.existsSync(rootDir)) return null;
    const folderIds = fs
      .readdirSync(rootDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);

    for (const folderId of folderIds) {
      const entries = readManifest(folderId);
      const index = entries.findIndex((e) => e.id === fileId);
      if (index !== -1) {
        return { folderId, entries, index, entry: entries[index] };
      }
    }
    return null;
  }

  async function listFiles(folderId) {
    ensureDemoSeed(folderId);
    const entries = readManifest(folderId);
    return entries
      .slice()
      .sort((a, b) => String(b.modifiedTime).localeCompare(String(a.modifiedTime)))
      .map((entry) => toPublicMockFile(entry, folderId));
  }

  async function getFileMetadata(fileId) {
    const found = locateFile(fileId);
    if (!found) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_FILE_NOT_FOUND,
        httpStatus: 404,
        userMessage: 'Mock Drive dosyası bulunamadı.',
        retryable: false,
      });
    }
    return toPublicMockFile(found.entry, found.folderId);
  }

  async function uploadNewFile({ folderId, fileName, mimeType, buffer, description = '' }) {
    ensureDemoSeed(folderId);
    const entries = readManifest(folderId);
    const fileId = `mockfile_${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();

    const dir = getFolderDir(folderId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(getBlobPath(folderId, fileId), buffer);

    const entry = {
      id: fileId,
      name: fileName,
      mimeType: mimeType || 'application/octet-stream',
      size: buffer.length,
      description: String(description || ''),
      revision: 1,
      createdTime: now,
      modifiedTime: now,
    };
    entries.push(entry);
    writeManifest(folderId, entries);
    return toPublicMockFile(entry, folderId);
  }

  async function updateFileMetadata({ fileId, name, description }) {
    const found = locateFile(fileId);
    if (!found) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_FILE_NOT_FOUND,
        httpStatus: 404,
        userMessage: 'Güncellenecek dosya Mock Drive içinde bulunamadı.',
        retryable: false,
      });
    }

    const nextEntry = {
      ...found.entry,
      name: name !== undefined ? String(name).trim() || found.entry.name : found.entry.name,
      description: description !== undefined ? String(description) : found.entry.description,
      revision: Number(found.entry.revision || 1) + 1,
      modifiedTime: new Date().toISOString(),
    };
    found.entries[found.index] = nextEntry;
    writeManifest(found.folderId, found.entries);
    return toPublicMockFile(nextEntry, found.folderId);
  }

  async function updateExistingFile({ fileId, fileName, mimeType, buffer, description }) {
    const found = locateFile(fileId);
    if (!found) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_FILE_NOT_FOUND,
        httpStatus: 404,
        userMessage: 'Güncellenecek dosya Mock Drive içinde bulunamadı.',
        retryable: false,
      });
    }

    fs.writeFileSync(getBlobPath(found.folderId, fileId), buffer);
    const nextEntry = {
      ...found.entry,
      name: fileName,
      mimeType: mimeType || found.entry.mimeType,
      size: buffer.length,
      description: description !== undefined ? String(description) : found.entry.description,
      revision: Number(found.entry.revision || 1) + 1,
      modifiedTime: new Date().toISOString(),
    };
    found.entries[found.index] = nextEntry;
    writeManifest(found.folderId, found.entries);
    return toPublicMockFile(nextEntry, found.folderId);
  }

  async function downloadFile(fileId) {
    const found = locateFile(fileId);
    if (!found) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_FILE_NOT_FOUND,
        httpStatus: 404,
        userMessage: 'İndirilecek dosya Mock Drive içinde bulunamadı.',
        retryable: false,
      });
    }
    const blobPath = getBlobPath(found.folderId, fileId);
    const buffer = fs.existsSync(blobPath) ? fs.readFileSync(blobPath) : Buffer.alloc(0);
    return {
      file: toPublicMockFile(found.entry, found.folderId),
      buffer,
    };
  }

  const resumableSessions = new Map();

  async function initResumableUpload({ folderId, fileName, mimeType, totalSize, description = '' }) {
    const sessionId = `mock_res_${crypto.randomUUID().slice(0, 12)}`;
    const tmpDir = path.join(rootDir, '_resumable');
    fs.mkdirSync(tmpDir, { recursive: true });
    const partPath = path.join(tmpDir, `${sessionId}.part`);
    fs.writeFileSync(partPath, Buffer.alloc(0));
    resumableSessions.set(sessionId, {
      folderId,
      fileName,
      mimeType,
      totalSize,
      description,
      partPath,
    });
    return { uploadSessionUri: `mock://${sessionId}` };
  }

  async function uploadResumableChunk({ uploadSessionUri, chunkBuffer, end, totalSize }) {
    const sessionId = String(uploadSessionUri || '').replace(/^mock:\/\//, '');
    const session = resumableSessions.get(sessionId);
    if (!session) {
      throw new DriveError({
        code: DRIVE_ERROR_CODES.DRIVE_VALIDATION_ERROR,
        httpStatus: 400,
        userMessage: 'Mock parçalı yükleme oturumu bulunamadı veya süresi doldu.',
        retryable: false,
      });
    }
    fs.appendFileSync(session.partPath, chunkBuffer);
    if (end + 1 < totalSize) {
      return { completed: false, nextOffset: end + 1 };
    }
    const fullBuffer = fs.readFileSync(session.partPath);
    fs.rmSync(session.partPath, { force: true });
    resumableSessions.delete(sessionId);
    const file = await uploadNewFile({
      folderId: session.folderId,
      fileName: session.fileName,
      mimeType: session.mimeType,
      buffer: fullBuffer,
      description: session.description,
    });
    return { completed: true, file };
  }

  return {
    mode: modeLabel,
    listFiles,
    getFileMetadata,
    uploadNewFile,
    initResumableUpload,
    uploadResumableChunk,
    updateFileMetadata,
    updateExistingFile,
    downloadFile,
    getAuthSummary: () => ({
      configured: modeLabel === 'mock',
      authType: 'mock',
      oauthClientConfigured: false,
      hasRefreshToken: false,
      hasSessionToken: false,
      clientIdMasked: null,
      redirectUri: null,
      source: modeLabel === 'mock_fallback' ? 'fallback:mock-local' : 'mock:local-filesystem',
      error: null,
    }),
  };
}
