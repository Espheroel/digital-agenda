import crypto from 'node:crypto';
import { createServerSupabaseClient } from '../supabase/client.js';
import { AuthError, hashPassword, hashSessionToken, verifyPassword } from './auth.js';
import {
  TASK_PRIORITIES,
  normalizeIdeaStatus,
  normalizeProjectStatus,
  normalizeTaskStatus,
} from './schema.js';

const SENSITIVE_META_KEY = /secret|private_?key|token|password|credential|service_?account_?json/i;
const AVATAR_COLORS = ['#2563eb', '#0d9488', '#7c3aed', '#d97706', '#dc2626', '#059669'];
const ENC_PREFIX = 'enc:v1:';

function nowIso() {
  return new Date().toISOString();
}

function sanitizeMetadata(meta) {
  if (!meta || typeof meta !== 'object') return {};
  const clean = {};
  for (const [key, value] of Object.entries(meta)) {
    if (SENSITIVE_META_KEY.test(key)) continue;
    if (value === undefined) continue;
    clean[key] = value;
  }
  return clean;
}

function deriveKey(rawSecret) {
  return crypto
    .createHash('sha256')
    .update(String(rawSecret || 'ajanda-dev-fallback-key'))
    .digest();
}

function encryptToken(plaintext, key) {
  const value = String(plaintext || '');
  if (!value) return '';
  if (value.startsWith(ENC_PREFIX)) return value;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

function decryptToken(stored, key) {
  const value = String(stored || '');
  if (!value) return '';
  if (!value.startsWith(ENC_PREFIX)) return value;
  const parts = value.slice(ENC_PREFIX.length).split(':');
  if (parts.length !== 3) return '';
  try {
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const ciphertext = Buffer.from(parts[2], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function toPublicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    avatarColor: row.avatar_color,
    createdAt: row.created_at,
  };
}

function assertOk(result, context) {
  if (result?.error) {
    throw new Error(`[supabase:${context}] ${result.error.message}`);
  }
  return result.data;
}

function normalizeTags(tags) {
  if (Array.isArray(tags)) {
    return [...new Set(tags.map((t) => String(t).trim()).filter(Boolean))].slice(0, 8);
  }
  if (typeof tags === 'string') {
    return [...new Set(tags.split(',').map((t) => t.trim()).filter(Boolean))].slice(0, 8);
  }
  return [];
}

function normalizeDueDate(value) {
  if (!value) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

/**
 * Supabase Postgres-backed Auth & Data store implementing the same API surface
 * as the local SQLite `createAuthDb` layer.
 * Uses SUPABASE_SECRET_KEY strictly on the backend (tables have RLS enabled and
 * direct anon/authenticated access revoked).
 */
export function createSupabaseAuthDb(config, clientOverride = null) {
  const supabase = clientOverride || createServerSupabaseClient(config);
  const encKey = deriveKey(config.oauthTokenEncryptionKey || config.sessionSecret);
  const oauthCache = new Map();

  async function init() {
    const res = await supabase.from('oauth_tokens').select('*');
    if (!res.error && Array.isArray(res.data)) {
      for (const row of res.data) {
        oauthCache.set(row.provider, {
          provider: row.provider,
          accessToken: decryptToken(row.access_token, encKey),
          refreshToken: decryptToken(row.refresh_token, encKey),
          expiresAt: row.expires_at || null,
          connectedEmail: row.connected_email || '',
          connectedName: row.connected_name || '',
          grantedScopes: row.granted_scopes || '',
          updatedAt: row.updated_at,
        });
      }
    }
  }

  async function createSession(userId) {
    const token = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashSessionToken(token);
    const createdAt = nowIso();
    const ttlMs = (config.sessionTtlHours || 168) * 3600 * 1000;
    const expiresAt = new Date(Date.now() + ttlMs).toISOString();
    assertOk(
      await supabase
        .from('sessions')
        .insert({ token_hash: tokenHash, user_id: userId, expires_at: expiresAt, created_at: createdAt }),
      'sessions.insert'
    );
    return { token, expiresAt };
  }

  const auth = {
    async registerUser({ name, email, password, role = 'Ekip Üyesi', avatarColor = null }) {
      const cleanName = String(name ?? '').trim();
      const cleanEmail = String(email ?? '').trim().toLowerCase();
      const cleanPassword = String(password ?? '');
      const cleanRole = String(role || 'Ekip Üyesi').trim();

      if (cleanName.length < 2) {
        throw new AuthError('Ad soyad en az 2 karakter olmalıdır.', 400, 'VALIDATION_ERROR');
      }
      if (!cleanEmail.includes('@') || !cleanEmail.includes('.')) {
        throw new AuthError('Geçerli bir e-posta adresi girin.', 400, 'VALIDATION_ERROR');
      }
      if (cleanPassword.length < 6) {
        throw new AuthError('Şifre en az 6 karakter olmalıdır.', 400, 'VALIDATION_ERROR');
      }

      const existing = assertOk(
        await supabase.from('users').select('id').ilike('email', cleanEmail).maybeSingle(),
        'users.checkEmail'
      );
      if (existing) {
        throw new AuthError('Bu e-posta adresi zaten kayıtlı.', 409, 'EMAIL_EXISTS');
      }

      const id = `usr_${crypto.randomUUID().slice(0, 12)}`;
      const color =
        avatarColor || AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
      const createdAt = nowIso();
      const inserted = assertOk(
        await supabase
          .from('users')
          .insert({
            id,
            name: cleanName,
            email: cleanEmail,
            role: cleanRole,
            avatar_color: color,
            password_hash: hashPassword(cleanPassword),
            created_at: createdAt,
          })
          .select('id, name, email, role, avatar_color, created_at')
          .single(),
        'users.insert'
      );
      const session = await createSession(id);
      return { user: toPublicUser(inserted), ...session };
    },

    async ensureUserSeed({ id, name, email, role, avatarColor, password }) {
      const existing = assertOk(
        await supabase
          .from('users')
          .select('id, name, email, role, avatar_color, created_at')
          .ilike('email', email)
          .maybeSingle(),
        'users.seedFind'
      );
      if (existing) return toPublicUser(existing);
      const inserted = assertOk(
        await supabase
          .from('users')
          .insert({
            id: id || `usr_${crypto.randomUUID().slice(0, 12)}`,
            name,
            email: email.toLowerCase(),
            role: role || 'Ekip Üyesi',
            avatar_color: avatarColor || '#2563eb',
            password_hash: hashPassword(password),
            created_at: nowIso(),
          })
          .select('id, name, email, role, avatar_color, created_at')
          .single(),
        'users.seedInsert'
      );
      return toPublicUser(inserted);
    },

    async loginUser({ email, password }) {
      const cleanEmail = String(email ?? '').trim().toLowerCase();
      const cleanPassword = String(password ?? '');
      if (!cleanEmail || !cleanPassword) {
        throw new AuthError('E-posta ve şifre zorunludur.', 400, 'VALIDATION_ERROR');
      }
      const row = assertOk(
        await supabase.from('users').select('*').ilike('email', cleanEmail).maybeSingle(),
        'users.login'
      );
      if (!row || !verifyPassword(cleanPassword, row.password_hash)) {
        throw new AuthError('E-posta veya şifre hatalı.', 401, 'INVALID_CREDENTIALS');
      }
      await supabase.from('sessions').delete().lte('expires_at', nowIso());
      const session = await createSession(row.id);
      return { user: toPublicUser(row), ...session };
    },

    async logoutByToken(token) {
      if (!token) return;
      await supabase.from('sessions').delete().eq('token_hash', hashSessionToken(token));
    },

    async getSessionUser(token) {
      if (!token) return null;
      const tokenHash = hashSessionToken(token);
      const row = assertOk(
        await supabase
          .from('sessions')
          .select('token_hash, expires_at, users(id, name, email, role, avatar_color, created_at)')
          .eq('token_hash', tokenHash)
          .maybeSingle(),
        'sessions.get'
      );
      if (!row || !row.users) return null;
      if (row.expires_at <= nowIso()) {
        await supabase.from('sessions').delete().eq('token_hash', tokenHash);
        return null;
      }
      return toPublicUser(row.users);
    },

    async getUserById(id) {
      if (!id) return null;
      const row = assertOk(
        await supabase
          .from('users')
          .select('id, name, email, role, avatar_color, created_at')
          .eq('id', id)
          .maybeSingle(),
        'users.getById'
      );
      return toPublicUser(row);
    },

    async listUsers() {
      const rows = assertOk(
        await supabase
          .from('users')
          .select('id, name, email, role, avatar_color, created_at')
          .order('name', { ascending: true }),
        'users.list'
      );
      return (rows || []).map(toPublicUser);
    },

    async updateUserProfile(id, patch = {}) {
      const existing = await auth.getUserById(id);
      if (!existing) return null;
      const updatePayload = {};
      if (patch.name !== undefined && String(patch.name).trim().length >= 2) {
        updatePayload.name = String(patch.name).trim();
      }
      if (patch.role !== undefined && String(patch.role).trim()) {
        updatePayload.role = String(patch.role).trim().slice(0, 48);
      }
      if (patch.avatarColor && /^#[0-9a-fA-F]{6}$/.test(String(patch.avatarColor).trim())) {
        updatePayload.avatar_color = String(patch.avatarColor).trim();
      }
      if (Object.keys(updatePayload).length === 0) return existing;
      const row = assertOk(
        await supabase
          .from('users')
          .update(updatePayload)
          .eq('id', id)
          .select('id, name, email, role, avatar_color, created_at')
          .single(),
        'users.updateProfile'
      );
      return toPublicUser(row);
    },

    createSessionForUser: createSession,
  };

  async function mapProjectRows(rows) {
    if (!rows || rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const [ideasRes, tasksRes, usersRes] = await Promise.all([
      supabase.from('ideas').select('project_id, status').in('project_id', ids),
      supabase.from('tasks').select('project_id, status').in('project_id', ids),
      supabase.from('users').select('id, name'),
    ]);
    const userNames = new Map((usersRes.data || []).map((u) => [u.id, u.name]));
    const ideaCounts = new Map();
    const approvedCounts = new Map();
    for (const i of ideasRes.data || []) {
      ideaCounts.set(i.project_id, (ideaCounts.get(i.project_id) || 0) + 1);
      if (i.status === 'approved') {
        approvedCounts.set(i.project_id, (approvedCounts.get(i.project_id) || 0) + 1);
      }
    }
    const openCounts = new Map();
    const doneCounts = new Map();
    for (const t of tasksRes.data || []) {
      if (t.status === 'done') doneCounts.set(t.project_id, (doneCounts.get(t.project_id) || 0) + 1);
      else openCounts.set(t.project_id, (openCounts.get(t.project_id) || 0) + 1);
    }

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      status: normalizeProjectStatus(row.status, 'active') || 'active',
      description: row.description || '',
      drive_folder_id: row.drive_folder_id || '',
      driveFolderId: row.drive_folder_id || '',
      created_by: row.created_by || null,
      createdBy: row.created_by || null,
      creatorName: userNames.get(row.created_by) || null,
      idea_count: ideaCounts.get(row.id) || 0,
      ideaCount: ideaCounts.get(row.id) || 0,
      approved_idea_count: approvedCounts.get(row.id) || 0,
      approvedIdeaCount: approvedCounts.get(row.id) || 0,
      open_task_count: openCounts.get(row.id) || 0,
      openTaskCount: openCounts.get(row.id) || 0,
      done_task_count: doneCounts.get(row.id) || 0,
      doneTaskCount: doneCounts.get(row.id) || 0,
      created_at: row.created_at,
      createdAt: row.created_at,
      updated_at: row.updated_at,
      updatedAt: row.updated_at,
    }));
  }

  const projects = {
    async list({ status = null, q = null } = {}) {
      let query = supabase.from('projects').select('*').order('updated_at', { ascending: false });
      if (status) {
        const norm = normalizeProjectStatus(status, null);
        if (norm) query = query.eq('status', norm);
      }
      if (q && String(q).trim()) {
        const term = String(q).trim().replace(/[,%()]/g, '');
        if (term) query = query.or(`name.ilike.%${term}%,description.ilike.%${term}%,drive_folder_id.ilike.%${term}%`);
      }
      const rows = assertOk(await query, 'projects.list');
      return mapProjectRows(rows || []);
    },
    async getById(id) {
      if (!id) return null;
      const row = assertOk(
        await supabase.from('projects').select('*').eq('id', id).maybeSingle(),
        'projects.getById'
      );
      if (!row) return null;
      const [mapped] = await mapProjectRows([row]);
      return mapped;
    },
    async create({ id = null, name, status = 'active', description = '', driveFolderId = '', drive_folder_id = null, createdBy = null, createdAt = null }) {
      const cleanName = String(name ?? '').trim();
      if (!cleanName) throw new Error('Proje adı zorunludur.');
      const timestamp = createdAt || nowIso();
      const row = assertOk(
        await supabase
          .from('projects')
          .insert({
            id: id || `prj_${crypto.randomUUID().slice(0, 12)}`,
            name: cleanName,
            status: normalizeProjectStatus(status, 'active') || 'active',
            description: String(description ?? '').trim(),
            drive_folder_id: String(drive_folder_id ?? driveFolderId ?? '').trim(),
            created_by: createdBy || null,
            created_at: timestamp,
            updated_at: timestamp,
          })
          .select('*')
          .single(),
        'projects.create'
      );
      const [mapped] = await mapProjectRows([row]);
      return mapped;
    },
    async update(id, patch = {}) {
      const existing = await projects.getById(id);
      if (!existing) return null;
      const updatePayload = { updated_at: nowIso() };
      if (patch.name !== undefined) {
        const cleanName = String(patch.name).trim();
        if (!cleanName) throw new Error('Proje adı boş olamaz.');
        updatePayload.name = cleanName;
      }
      if (patch.status !== undefined) {
        updatePayload.status = normalizeProjectStatus(patch.status, null) || existing.status;
      }
      if (patch.description !== undefined) updatePayload.description = String(patch.description).trim();
      if (patch.drive_folder_id !== undefined || patch.driveFolderId !== undefined) {
        updatePayload.drive_folder_id = String(patch.drive_folder_id ?? patch.driveFolderId ?? '').trim();
      }
      const row = assertOk(
        await supabase.from('projects').update(updatePayload).eq('id', id).select('*').single(),
        'projects.update'
      );
      const [mapped] = await mapProjectRows([row]);
      return mapped;
    },
    async touchUpdatedAt(id) {
      if (!id) return;
      await supabase.from('projects').update({ updated_at: nowIso() }).eq('id', id);
    },
    async delete(id) {
      const res = await supabase.from('projects').delete().eq('id', id).select('id');
      return !res.error && (res.data?.length || 0) > 0;
    },
  };

  async function mapIdeaRows(rows) {
    if (!rows || rows.length === 0) return [];
    const ideaIds = rows.map((r) => r.id);
    const [commentsRes, votesRes, usersRes] = await Promise.all([
      supabase.from('idea_comments').select('*').in('idea_id', ideaIds).order('created_at', { ascending: true }),
      supabase.from('idea_votes').select('idea_id, user_id').in('idea_id', ideaIds),
      supabase.from('users').select('id, name, avatar_color'),
    ]);
    const userMap = new Map((usersRes.data || []).map((u) => [u.id, u]));
    const grouped = new Map();
    for (const c of commentsRes.data || []) {
      const u = userMap.get(c.author_id);
      const mapped = {
        id: c.id,
        idea_id: c.idea_id,
        ideaId: c.idea_id,
        author_id: c.author_id,
        authorId: c.author_id,
        author_name: u?.name || 'Bilinmeyen',
        authorName: u?.name || 'Bilinmeyen',
        authorColor: u?.avatar_color || '#64748b',
        body: c.body,
        created_at: c.created_at,
        createdAt: c.created_at,
      };
      if (!grouped.has(c.idea_id)) grouped.set(c.idea_id, []);
      grouped.get(c.idea_id).push(mapped);
    }
    const votesByIdea = new Map();
    for (const v of votesRes.data || []) {
      if (!votesByIdea.has(v.idea_id)) votesByIdea.set(v.idea_id, []);
      votesByIdea.get(v.idea_id).push(v.user_id);
    }

    return rows.map((row) => {
      const u = userMap.get(row.author_id);
      const authorName = row.author_name || u?.name || 'Bilinmeyen';
      const content = row.content || row.description || '';
      const voterIds = votesByIdea.get(row.id) || [];
      return {
        id: row.id,
        project_id: row.project_id,
        projectId: row.project_id,
        title: row.title,
        content,
        description: content,
        status: normalizeIdeaStatus(row.status, 'review') || 'review',
        tags: Array.isArray(row.tags_json) ? row.tags_json : [],
        author_id: row.author_id,
        authorId: row.author_id,
        author_name: authorName,
        authorName,
        authorColor: u?.avatar_color || '#64748b',
        vote_count: voterIds.length,
        voteCount: voterIds.length,
        voter_ids: voterIds,
        voterIds,
        comments: grouped.get(row.id) || [],
        created_at: row.created_at,
        createdAt: row.created_at,
        updated_at: row.updated_at,
        updatedAt: row.updated_at,
      };
    });
  }

  const ideas = {
    async listByProject(projectId, { status = null } = {}) {
      let query = supabase
        .from('ideas')
        .select('*')
        .eq('project_id', projectId)
        .order('created_at', { ascending: false });
      if (status) {
        const norm = normalizeIdeaStatus(status, null);
        if (norm) query = query.eq('status', norm);
      }
      const rows = assertOk(await query, 'ideas.listByProject');
      return mapIdeaRows(rows || []);
    },
    async getById(ideaId) {
      if (!ideaId) return null;
      const row = assertOk(
        await supabase.from('ideas').select('*').eq('id', ideaId).maybeSingle(),
        'ideas.getById'
      );
      if (!row) return null;
      const [mapped] = await mapIdeaRows([row]);
      return mapped;
    },
    async create({ id = null, projectId, title, content = null, description = '', status = 'review', tags = [], authorId = null, authorName = '', createdAt = null }) {
      const cleanTitle = String(title ?? '').trim();
      if (!cleanTitle) throw new Error('Fikir başlığı zorunludur.');
      const cleanContent = String(content ?? description ?? '').trim();
      const timestamp = createdAt || nowIso();
      const row = assertOk(
        await supabase
          .from('ideas')
          .insert({
            id: id || `ide_${crypto.randomUUID().slice(0, 12)}`,
            project_id: projectId,
            author_name: String(authorName || '').trim(),
            title: cleanTitle,
            content: cleanContent,
            description: cleanContent,
            status: normalizeIdeaStatus(status, 'review') || 'review',
            tags_json: normalizeTags(tags),
            author_id: authorId || null,
            created_at: timestamp,
            updated_at: timestamp,
          })
          .select('*')
          .single(),
        'ideas.create'
      );
      const [mapped] = await mapIdeaRows([row]);
      return mapped;
    },
    async update(ideaId, patch = {}) {
      const existing = await ideas.getById(ideaId);
      if (!existing) return null;
      const updatePayload = { updated_at: nowIso() };
      if (patch.title !== undefined) {
        const cleanTitle = String(patch.title).trim();
        if (!cleanTitle) throw new Error('Fikir başlığı boş olamaz.');
        updatePayload.title = cleanTitle;
      }
      if (patch.content !== undefined || patch.description !== undefined) {
        const cleanContent = String(patch.content ?? patch.description ?? '').trim();
        updatePayload.content = cleanContent;
        updatePayload.description = cleanContent;
      }
      if (patch.status !== undefined) {
        updatePayload.status = normalizeIdeaStatus(patch.status, null) || existing.status;
      }
      if (patch.tags !== undefined) updatePayload.tags_json = normalizeTags(patch.tags);
      const row = assertOk(
        await supabase.from('ideas').update(updatePayload).eq('id', ideaId).select('*').single(),
        'ideas.update'
      );
      const [mapped] = await mapIdeaRows([row]);
      return mapped;
    },
    async delete(ideaId) {
      const res = await supabase.from('ideas').delete().eq('id', ideaId).select('id');
      return !res.error && (res.data?.length || 0) > 0;
    },
    async addComment({ id = null, ideaId, authorId = null, body, createdAt = null }) {
      const cleanBody = String(body ?? '').trim();
      if (!cleanBody) throw new Error('Yorum metni boş olamaz.');
      const timestamp = createdAt || nowIso();
      const inserted = assertOk(
        await supabase
          .from('idea_comments')
          .insert({
            id: id || `cmt_${crypto.randomUUID().slice(0, 12)}`,
            idea_id: ideaId,
            author_id: authorId || null,
            body: cleanBody,
            created_at: timestamp,
          })
          .select('*')
          .single(),
        'idea_comments.insert'
      );
      await supabase.from('ideas').update({ updated_at: timestamp }).eq('id', ideaId);
      const author = authorId ? await auth.getUserById(authorId) : null;
      return {
        id: inserted.id,
        idea_id: inserted.idea_id,
        ideaId: inserted.idea_id,
        author_id: inserted.author_id,
        authorId: inserted.author_id,
        author_name: author?.name || 'Bilinmeyen',
        authorName: author?.name || 'Bilinmeyen',
        authorColor: author?.avatarColor || '#64748b',
        body: inserted.body,
        created_at: inserted.created_at,
        createdAt: inserted.created_at,
      };
    },
    async toggleVote(ideaId, userId) {
      if (!ideaId || !userId) return null;
      const existing = assertOk(
        await supabase
          .from('idea_votes')
          .select('idea_id')
          .eq('idea_id', ideaId)
          .eq('user_id', userId)
          .maybeSingle(),
        'idea_votes.check'
      );
      let voted = false;
      if (existing) {
        assertOk(
          await supabase.from('idea_votes').delete().eq('idea_id', ideaId).eq('user_id', userId),
          'idea_votes.delete'
        );
        voted = false;
      } else {
        assertOk(
          await supabase.from('idea_votes').insert({
            idea_id: ideaId,
            user_id: userId,
            created_at: nowIso(),
          }),
          'idea_votes.insert'
        );
        voted = true;
      }
      const idea = await ideas.getById(ideaId);
      return idea ? { idea, voted, voteCount: idea.voteCount } : null;
    },
  };

  function mapSubtaskRow(row) {
    return {
      id: row.id,
      task_id: row.task_id,
      taskId: row.task_id,
      title: row.title,
      done: Boolean(row.done),
      position: Number(row.position || 0),
      created_at: row.created_at,
      createdAt: row.created_at,
    };
  }

  async function mapTaskRows(rows) {
    if (!rows || rows.length === 0) return [];
    const taskIds = rows.map((r) => r.id);
    const [projectsRes, usersRes, subtasksRes] = await Promise.all([
      supabase.from('projects').select('id, name'),
      supabase.from('users').select('id, name, avatar_color'),
      supabase
        .from('task_subtasks')
        .select('*')
        .in('task_id', taskIds)
        .order('position', { ascending: true })
        .order('created_at', { ascending: true }),
    ]);
    const projMap = new Map((projectsRes.data || []).map((p) => [p.id, p.name]));
    const userMap = new Map((usersRes.data || []).map((u) => [u.id, u]));
    const subtasksByTask = new Map();
    for (const s of subtasksRes.data || []) {
      if (!subtasksByTask.has(s.task_id)) subtasksByTask.set(s.task_id, []);
      subtasksByTask.get(s.task_id).push(mapSubtaskRow(s));
    }
    return rows.map((row) => {
      const u = userMap.get(row.assignee_id);
      const assigneeText = row.assignee || u?.name || '';
      const subtasks = subtasksByTask.get(row.id) || [];
      const subtaskDoneCount = subtasks.filter((s) => s.done).length;
      return {
        id: row.id,
        project_id: row.project_id,
        projectId: row.project_id,
        project_name: projMap.get(row.project_id) || null,
        projectName: projMap.get(row.project_id) || null,
        title: row.title,
        description: row.description || '',
        status: normalizeTaskStatus(row.status, 'todo') || 'todo',
        priority: row.priority || 'ORTA',
        assignee: assigneeText,
        assigneeName: assigneeText || null,
        assignee_id: row.assignee_id || null,
        assigneeId: row.assignee_id || null,
        assigneeColor: u?.avatar_color || '#64748b',
        due_date: row.due_date || null,
        dueDate: row.due_date || null,
        subtasks,
        subtask_count: subtasks.length,
        subtaskCount: subtasks.length,
        subtask_done_count: subtaskDoneCount,
        subtaskDoneCount,
        created_by: row.created_by || null,
        createdBy: row.created_by || null,
        created_at: row.created_at,
        createdAt: row.created_at,
        updated_at: row.updated_at,
        updatedAt: row.updated_at,
      };
    });
  }

  const tasks = {
    async list({ projectId = null, status = null, assigneeId = null, q = null } = {}) {
      let query = supabase
        .from('tasks')
        .select('*')
        .order('due_date', { ascending: true, nullsFirst: false })
        .order('created_at', { ascending: false });
      if (projectId) query = query.eq('project_id', projectId);
      if (status) {
        const norm = normalizeTaskStatus(status, null);
        if (norm) query = query.eq('status', norm);
      }
      if (assigneeId) query = query.eq('assignee_id', assigneeId);
      if (q && String(q).trim()) {
        const term = String(q).trim().replace(/[,%()]/g, '');
        if (term) query = query.or(`title.ilike.%${term}%,description.ilike.%${term}%,assignee.ilike.%${term}%`);
      }
      const rows = assertOk(await query, 'tasks.list');
      return mapTaskRows(rows || []);
    },
    async getById(taskId) {
      if (!taskId) return null;
      const row = assertOk(
        await supabase.from('tasks').select('*').eq('id', taskId).maybeSingle(),
        'tasks.getById'
      );
      if (!row) return null;
      const [mapped] = await mapTaskRows([row]);
      return mapped;
    },
    async create({ id = null, projectId, title, description = '', status = 'todo', priority = 'ORTA', assignee = '', assigneeId = null, dueDate = null, createdBy = null, createdAt = null }) {
      const cleanTitle = String(title ?? '').trim();
      if (!cleanTitle) throw new Error('Görev başlığı zorunludur.');
      let resolvedAssignee = String(assignee || '').trim();
      if (!resolvedAssignee && assigneeId) {
        const u = await auth.getUserById(assigneeId);
        resolvedAssignee = u?.name || '';
      }
      const timestamp = createdAt || nowIso();
      const row = assertOk(
        await supabase
          .from('tasks')
          .insert({
            id: id || `tsk_${crypto.randomUUID().slice(0, 12)}`,
            project_id: projectId,
            title: cleanTitle,
            description: String(description ?? '').trim(),
            status: normalizeTaskStatus(status, 'todo') || 'todo',
            priority: TASK_PRIORITIES.includes(priority) ? priority : 'ORTA',
            assignee: resolvedAssignee,
            assignee_id: assigneeId || null,
            due_date: normalizeDueDate(dueDate),
            created_by: createdBy || null,
            created_at: timestamp,
            updated_at: timestamp,
          })
          .select('*')
          .single(),
        'tasks.create'
      );
      const [mapped] = await mapTaskRows([row]);
      return mapped;
    },
    async update(taskId, patch = {}) {
      const existing = await tasks.getById(taskId);
      if (!existing) return null;
      const updatePayload = { updated_at: nowIso() };
      if (patch.title !== undefined) {
        const cleanTitle = String(patch.title).trim();
        if (!cleanTitle) throw new Error('Görev başlığı boş olamaz.');
        updatePayload.title = cleanTitle;
      }
      if (patch.description !== undefined) updatePayload.description = String(patch.description).trim();
      if (patch.status !== undefined) {
        updatePayload.status = normalizeTaskStatus(patch.status, null) || existing.status;
      }
      if (patch.priority !== undefined && TASK_PRIORITIES.includes(patch.priority)) {
        updatePayload.priority = patch.priority;
      }
      if (patch.assigneeId !== undefined) updatePayload.assignee_id = patch.assigneeId || null;
      if (patch.assignee !== undefined) updatePayload.assignee = String(patch.assignee || '').trim();
      if (patch.dueDate !== undefined) updatePayload.due_date = normalizeDueDate(patch.dueDate);
      const row = assertOk(
        await supabase.from('tasks').update(updatePayload).eq('id', taskId).select('*').single(),
        'tasks.update'
      );
      const [mapped] = await mapTaskRows([row]);
      return mapped;
    },
    async delete(taskId) {
      const res = await supabase.from('tasks').delete().eq('id', taskId).select('id');
      return !res.error && (res.data?.length || 0) > 0;
    },
    async addSubtask({ id = null, taskId, title }) {
      const cleanTitle = String(title ?? '').trim();
      if (!cleanTitle) throw new Error('Alt görev başlığı zorunludur.');
      const existingSubs = assertOk(
        await supabase.from('task_subtasks').select('position').eq('task_id', taskId),
        'task_subtasks.maxPos'
      );
      const nextPos = (existingSubs || []).reduce((m, r) => Math.max(m, Number(r.position || 0)), -1) + 1;
      const row = assertOk(
        await supabase
          .from('task_subtasks')
          .insert({
            id: id || `sub_${crypto.randomUUID().slice(0, 12)}`,
            task_id: taskId,
            title: cleanTitle,
            done: false,
            position: nextPos,
            created_at: nowIso(),
          })
          .select('*')
          .single(),
        'task_subtasks.insert'
      );
      return mapSubtaskRow(row);
    },
    async getSubtaskById(subtaskId) {
      if (!subtaskId) return null;
      const row = assertOk(
        await supabase.from('task_subtasks').select('*').eq('id', subtaskId).maybeSingle(),
        'task_subtasks.getById'
      );
      return row ? mapSubtaskRow(row) : null;
    },
    async updateSubtask(subtaskId, patch = {}) {
      const updatePayload = {};
      if (patch.title !== undefined) {
        const cleanTitle = String(patch.title).trim();
        if (!cleanTitle) throw new Error('Alt görev başlığı boş olamaz.');
        updatePayload.title = cleanTitle;
      }
      if (patch.done !== undefined) updatePayload.done = Boolean(patch.done);
      const row = assertOk(
        await supabase.from('task_subtasks').update(updatePayload).eq('id', subtaskId).select('*').single(),
        'task_subtasks.update'
      );
      return mapSubtaskRow(row);
    },
    async deleteSubtask(subtaskId) {
      const res = await supabase.from('task_subtasks').delete().eq('id', subtaskId).select('id');
      return !res.error && (res.data?.length || 0) > 0;
    },
  };

  const activityLogs = {
    async record({ projectId = null, actorId = null, actorName = 'Sistem', action, driveFileId = null, entityType = 'system', entityId = null, summary = '', meta = null, metadata = null, createdAt = null }) {
      const cleanMeta = sanitizeMetadata(meta || metadata || {});
      const resolvedDriveFileId =
        driveFileId || (entityType === 'drive_file' ? entityId : null) || null;
      const row = assertOk(
        await supabase
          .from('activity_logs')
          .insert({
            id: `log_${crypto.randomUUID().slice(0, 12)}`,
            project_id: projectId || null,
            actor_id: actorId || null,
            actor_name: String(actorName || 'Sistem'),
            action: String(action || 'unknown'),
            drive_file_id: resolvedDriveFileId,
            meta: cleanMeta,
            metadata_json: cleanMeta,
            entity_type: String(entityType || 'system'),
            entity_id: entityId || resolvedDriveFileId || null,
            summary: String(summary || ''),
            created_at: createdAt || nowIso(),
          })
          .select('*')
          .single(),
        'activity_logs.record'
      );
      return {
        id: row.id,
        project_id: row.project_id || null,
        projectId: row.project_id || null,
        actor_id: row.actor_id || null,
        actorId: row.actor_id || null,
        actor_name: row.actor_name,
        actorName: row.actor_name,
        action: row.action,
        drive_file_id: row.drive_file_id || null,
        driveFileId: row.drive_file_id || null,
        meta: row.meta || {},
        metadata: row.meta || {},
        entity_type: row.entity_type,
        entityType: row.entity_type,
        entity_id: row.entity_id || null,
        summary: row.summary,
        created_at: row.created_at,
        createdAt: row.created_at,
      };
    },

    async list({ projectId = null, entityType = null, action = null, limit = 100 } = {}) {
      const safeLimit = Math.max(1, Math.min(500, Number.parseInt(String(limit), 10) || 100));
      let query = supabase
        .from('activity_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(safeLimit);
      if (projectId) query = query.eq('project_id', projectId);
      if (entityType) query = query.eq('entity_type', entityType);
      if (action) query = query.eq('action', action);

      const [rows, projectsRes] = await Promise.all([
        query.then((r) => assertOk(r, 'activity_logs.list')),
        supabase.from('projects').select('id, name'),
      ]);
      const projMap = new Map((projectsRes.data || []).map((p) => [p.id, p.name]));
      return (rows || []).map((row) => ({
        id: row.id,
        project_id: row.project_id || null,
        projectId: row.project_id || null,
        project_name: projMap.get(row.project_id) || null,
        projectName: projMap.get(row.project_id) || null,
        actor_id: row.actor_id || null,
        actorId: row.actor_id || null,
        actor_name: row.actor_name,
        actorName: row.actor_name,
        action: row.action,
        drive_file_id: row.drive_file_id || null,
        driveFileId: row.drive_file_id || null,
        meta: row.meta || row.metadata_json || {},
        metadata: row.meta || row.metadata_json || {},
        entity_type: row.entity_type,
        entityType: row.entity_type,
        entity_id: row.entity_id || null,
        summary: row.summary,
        created_at: row.created_at,
        createdAt: row.created_at,
      }));
    },
  };

  const oauthTokens = {
    get(provider = 'google_drive') {
      return oauthCache.get(provider) || null;
    },
    save({
      provider = 'google_drive',
      accessToken = '',
      refreshToken = '',
      expiresAt = null,
      connectedEmail = '',
      connectedName = '',
      grantedScopes = '',
    }) {
      const prev = oauthCache.get(provider) || {};
      const next = {
        provider,
        accessToken: String(accessToken || ''),
        refreshToken: String(refreshToken || prev.refreshToken || ''),
        expiresAt: expiresAt || null,
        connectedEmail: String(connectedEmail || prev.connectedEmail || ''),
        connectedName: String(connectedName || prev.connectedName || ''),
        grantedScopes: String(grantedScopes || prev.grantedScopes || ''),
        updatedAt: nowIso(),
      };
      oauthCache.set(provider, next);
      // Persist asynchronously (encrypted) to Supabase Postgres
      supabase
        .from('oauth_tokens')
        .upsert(
          {
            provider,
            access_token: encryptToken(next.accessToken, encKey),
            refresh_token: encryptToken(next.refreshToken, encKey),
            expires_at: next.expiresAt,
            connected_email: next.connectedEmail,
            connected_name: next.connectedName,
            granted_scopes: next.grantedScopes,
            updated_at: next.updatedAt,
          },
          { onConflict: 'provider' }
        )
        .then((res) => {
          if (res?.error) {
            console.error('[supabase:oauth_tokens.save]', res.error.message);
          }
        });
      return next;
    },
    clear(provider = 'google_drive') {
      oauthCache.delete(provider);
      supabase
        .from('oauth_tokens')
        .delete()
        .eq('provider', provider)
        .then((res) => {
          if (res?.error) console.error('[supabase:oauth_tokens.clear]', res.error.message);
        });
    },
  };

  const STICKY_COLORS = ['amber', 'rose', 'sky', 'emerald', 'violet', 'orange'];
  const normStickyColor = (c) => {
    const v = String(c || 'amber').trim().toLowerCase();
    return STICKY_COLORS.includes(v) ? v : 'amber';
  };

  async function mapStickyRows(rows) {
    if (!rows || rows.length === 0) return [];
    const [projectsRes, usersRes] = await Promise.all([
      supabase.from('projects').select('id, name'),
      supabase.from('users').select('id, name, avatar_color'),
    ]);
    const projMap = new Map((projectsRes.data || []).map((p) => [p.id, p.name]));
    const userMap = new Map((usersRes.data || []).map((u) => [u.id, u]));
    return rows.map((row) => {
      const u = userMap.get(row.author_id);
      const authorName = row.author_name || u?.name || 'Bilinmeyen';
      return {
        id: row.id,
        project_id: row.project_id || null,
        projectId: row.project_id || null,
        project_name: projMap.get(row.project_id) || null,
        projectName: projMap.get(row.project_id) || null,
        author_id: row.author_id || null,
        authorId: row.author_id || null,
        author_name: authorName,
        authorName,
        authorColor: u?.avatar_color || '#64748b',
        title: row.title || '',
        content: row.content || '',
        color: normStickyColor(row.color),
        pinned: Boolean(row.pinned),
        created_at: row.created_at,
        createdAt: row.created_at,
        updated_at: row.updated_at,
        updatedAt: row.updated_at,
      };
    });
  }

  const stickyNotes = {
    async list({ color = null, projectId = null, q = null } = {}) {
      let query = supabase
        .from('sticky_notes')
        .select('*')
        .order('pinned', { ascending: false })
        .order('updated_at', { ascending: false });
      if (color && STICKY_COLORS.includes(String(color).toLowerCase())) {
        query = query.eq('color', String(color).toLowerCase());
      }
      if (projectId) query = query.eq('project_id', projectId);
      if (q && String(q).trim()) {
        const term = String(q).trim().replace(/[,%()]/g, '');
        if (term) query = query.or(`title.ilike.%${term}%,content.ilike.%${term}%,author_name.ilike.%${term}%`);
      }
      const rows = assertOk(await query, 'sticky_notes.list');
      return mapStickyRows(rows || []);
    },
    async getById(id) {
      if (!id) return null;
      const row = assertOk(
        await supabase.from('sticky_notes').select('*').eq('id', id).maybeSingle(),
        'sticky_notes.getById'
      );
      if (!row) return null;
      const [mapped] = await mapStickyRows([row]);
      return mapped;
    },
    async create({ id = null, projectId = null, authorId = null, authorName = '', title = '', content, color = 'amber', pinned = false, createdAt = null }) {
      const cleanTitle = String(title ?? '').trim();
      const cleanContent = String(content ?? '').trim();
      if (!cleanContent && !cleanTitle) throw new Error('Not içeriği veya başlık zorunludur.');
      const timestamp = createdAt || nowIso();
      const row = assertOk(
        await supabase
          .from('sticky_notes')
          .insert({
            id: id || `stk_${crypto.randomUUID().slice(0, 12)}`,
            project_id: projectId || null,
            author_id: authorId || null,
            author_name: String(authorName || '').trim(),
            title: cleanTitle,
            content: cleanContent || cleanTitle,
            color: normStickyColor(color),
            pinned: Boolean(pinned),
            created_at: timestamp,
            updated_at: timestamp,
          })
          .select('*')
          .single(),
        'sticky_notes.create'
      );
      const [mapped] = await mapStickyRows([row]);
      return mapped;
    },
    async update(id, patch = {}) {
      const existing = await stickyNotes.getById(id);
      if (!existing) return null;
      const updatePayload = { updated_at: nowIso() };
      if (patch.projectId !== undefined) updatePayload.project_id = patch.projectId || null;
      if (patch.title !== undefined) updatePayload.title = String(patch.title).trim();
      if (patch.content !== undefined) updatePayload.content = String(patch.content).trim();
      if (patch.color !== undefined) updatePayload.color = normStickyColor(patch.color);
      if (patch.pinned !== undefined) updatePayload.pinned = Boolean(patch.pinned);
      const row = assertOk(
        await supabase.from('sticky_notes').update(updatePayload).eq('id', id).select('*').single(),
        'sticky_notes.update'
      );
      const [mapped] = await mapStickyRows([row]);
      return mapped;
    },
    async delete(id) {
      const res = await supabase.from('sticky_notes').delete().eq('id', id).select('id');
      return !res.error && (res.data?.length || 0) > 0;
    },
  };

  return {
    db: null,
    provider: 'supabase',
    supabase,
    auth,
    activityLogs,
    projects,
    ideas,
    tasks,
    stickyNotes,
    oauthTokens,
    init,
    close() {},
  };
}
