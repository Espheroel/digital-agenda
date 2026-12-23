export const PROJECT_STATUSES = ['idea', 'active', 'done'];
export const IDEA_STATUSES = ['review', 'approved', 'archive'];
export const TASK_STATUSES = ['todo', 'doing', 'done'];
export const TASK_PRIORITIES = ['DUSUK', 'ORTA', 'YUKSEK'];
export const CORE_ACTIVITY_ACTIONS = ['list', 'upload', 'update', 'idea_create'];

const PROJECT_STATUS_ALIASES = {
  idea: 'idea',
  PLANLANDI: 'idea',
  planlandi: 'idea',
  active: 'active',
  AKTIF: 'active',
  aktif: 'active',
  BEKLEMEDE: 'active',
  beklemede: 'active',
  done: 'done',
  TAMAMLANDI: 'done',
  tamamlandi: 'done',
};

const IDEA_STATUS_ALIASES = {
  review: 'review',
  DEGERLENDIRILECEK: 'review',
  degerlendirilecek: 'review',
  approved: 'approved',
  ONAYLANDI: 'approved',
  onaylandi: 'approved',
  archive: 'archive',
  ARSIV: 'archive',
  arsiv: 'archive',
};

const TASK_STATUS_ALIASES = {
  todo: 'todo',
  YAPILACAK: 'todo',
  yapilacak: 'todo',
  doing: 'doing',
  DEVAM_EDIYOR: 'doing',
  devam_ediyor: 'doing',
  done: 'done',
  TAMAMLANDI: 'done',
  tamamlandi: 'done',
};

export function normalizeProjectStatus(value, fallback = 'active') {
  if (!value) return fallback;
  return PROJECT_STATUS_ALIASES[String(value).trim()] || null;
}

export function normalizeIdeaStatus(value, fallback = 'review') {
  if (!value) return fallback;
  return IDEA_STATUS_ALIASES[String(value).trim()] || null;
}

export function normalizeTaskStatus(value, fallback = 'todo') {
  if (!value) return fallback;
  return TASK_STATUS_ALIASES[String(value).trim()] || null;
}
