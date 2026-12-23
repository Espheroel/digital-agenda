export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function getInitials(name) {
  const parts = String(name || '?').trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('tr-TR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateOnly(isoDate) {
  if (!isoDate) return 'Tarihsiz';
  const [y, m, d] = String(isoDate).slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return String(isoDate);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('tr-TR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function todayIsoDate() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getDueClass(dueDate, status) {
  if (!dueDate || status === 'done') return '';
  const today = todayIsoDate();
  if (dueDate < today) return 'due-overdue';
  if (dueDate === today) return 'due-today';
  return '';
}

export const PROJECT_STATUS_META = {
  idea: { label: 'Fikir', badge: 'badge-slate' },
  active: { label: 'Aktif', badge: 'badge-blue' },
  done: { label: 'Tamamlandı', badge: 'badge-green' },
};

export const IDEA_STATUS_META = {
  review: { label: 'Değerlendirilecek', badge: 'badge-amber' },
  approved: { label: 'Onaylandı', badge: 'badge-green' },
  archive: { label: 'Arşiv', badge: 'badge-slate' },
};

export const TASK_STATUS_META = {
  todo: { label: 'Yapılacak', badge: 'badge-slate' },
  doing: { label: 'Devam Ediyor', badge: 'badge-blue' },
  done: { label: 'Tamamlandı', badge: 'badge-green' },
};

export const TASK_PRIORITY_META = {
  DUSUK: { label: 'Düşük', badge: 'badge-slate' },
  ORTA: { label: 'Orta', badge: 'badge-violet' },
  YUKSEK: { label: 'Yüksek', badge: 'badge-red' },
};

export function renderBadge(metaMap, key) {
  const meta = metaMap[key] || { label: key || '—', badge: 'badge-slate' };
  return `<span class="badge ${meta.badge}">${escapeHtml(meta.label)}</span>`;
}

export function getActionBadge(action) {
  const text = String(action || '').toLowerCase();
  if (text.includes('error')) return 'badge-red';
  if (text.includes('retry')) return 'badge-amber';
  if (text === 'upload' || text === 'update' || text === 'list' || text.startsWith('drive_')) {
    return 'badge-violet';
  }
  if (text.includes('delete')) return 'badge-red';
  if (text === 'idea_create' || text.includes('create')) return 'badge-green';
  return 'badge-blue';
}

const TR_MAP = {
  ç: 'c',
  Ç: 'c',
  ğ: 'g',
  Ğ: 'g',
  ı: 'i',
  İ: 'i',
  I: 'i',
  ö: 'o',
  Ö: 'o',
  ş: 's',
  Ş: 's',
  ü: 'u',
  Ü: 'u',
};

function slugifyPreview(stem) {
  return (
    String(stem || '')
      .replace(/[çÇğĞıİIöÖşŞüÜ]/g, (ch) => TR_MAP[ch] || ch)
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 80) || 'dosya'
  );
}

function splitName(fileName) {
  const clean = String(fileName || 'dosya').trim();
  const dot = clean.lastIndexOf('.');
  if (dot <= 0 || dot === clean.length - 1) return { stem: clean, ext: '' };
  return { stem: clean.slice(0, dot), ext: `.${clean.slice(dot + 1).toLowerCase()}` };
}

export function previewInitialFileName(originalName, customBaseName = '') {
  const { stem, ext } = splitName(originalName);
  const src = String(customBaseName || '').trim() || stem;
  const cleaned = src.replace(/_v\d+$/i, '');
  return `${slugifyPreview(cleaned)}_v1${ext}`;
}

export function previewNextFileName(currentName, uploadedName = '') {
  const current = splitName(currentName);
  const match = current.stem.match(/^(.*?)_v(\d+)$/i);
  const base = slugifyPreview(match ? match[1] : current.stem);
  const nextVer = (match ? Number.parseInt(match[2], 10) : 1) + 1;
  const ext = uploadedName ? splitName(uploadedName).ext || current.ext : current.ext;
  return `${base}_v${nextVer}${ext}`;
}


export function getRoleTone(role) {
  const r = String(role || '').toLocaleLowerCase('tr-TR');
  if (r.includes('lider') || r.includes('kurucu') || r.includes('yönetici') || r.includes('lead') || r.includes('pm')) {
    return 'role-indigo';
  }
  if (r.includes('backend') || r.includes('dev') || r.includes('geliştirici') || r.includes('yazılım') || r.includes('frontend')) {
    return 'role-emerald';
  }
  if (r.includes('tasarım') || r.includes('design') || r.includes('ui') || r.includes('ux') || r.includes('3d')) {
    return 'role-violet';
  }
  if (r.includes('pazarlama') || r.includes('içerik') || r.includes('marketing') || r.includes('sosyal')) {
    return 'role-amber';
  }
  return 'role-slate';
}

export function resolveMemberRole(team, { userId = null, name = '' } = {}) {
  const list = Array.isArray(team) ? team : [];
  if (userId) {
    const byId = list.find((u) => u.id === userId);
    if (byId?.role) return byId.role;
  }
  const cleanName = String(name || '').trim().toLowerCase();
  if (cleanName) {
    const byName = list.find((u) => String(u.name || '').trim().toLowerCase() === cleanName);
    if (byName?.role) return byName.role;
  }
  return '';
}

export function renderRolePill(role, { compact = false } = {}) {
  const clean = String(role || '').trim();
  if (!clean) return '';
  return `<span class="role-pill ${getRoleTone(clean)} ${compact ? 'role-pill-compact' : ''}">${escapeHtml(
    clean
  )}</span>`;
}

export function renderNameWithRole(name, role, { compact = false, strong = true } = {}) {
  const pill = renderRolePill(role, { compact });
  const label = strong ? `<strong>${escapeHtml(name || 'Bilinmeyen')}</strong>` : escapeHtml(name || 'Bilinmeyen');
  return `<span class="member-inline">${pill}${label}</span>`;
}
