import crypto from 'node:crypto';
import { nowIso } from '../db.js';

export const STICKY_NOTE_COLORS = ['amber', 'rose', 'sky', 'emerald', 'violet', 'orange'];

function normalizeColor(color) {
  const c = String(color || 'amber').trim().toLowerCase();
  return STICKY_NOTE_COLORS.includes(c) ? c : 'amber';
}

function mapRow(row) {
  if (!row) return null;
  const authorName = row.resolved_author_name || row.author_name || 'Bilinmeyen';
  return {
    id: row.id,
    project_id: row.project_id || null,
    projectId: row.project_id || null,
    project_name: row.project_name || null,
    projectName: row.project_name || null,
    author_id: row.author_id || null,
    authorId: row.author_id || null,
    author_name: authorName,
    authorName,
    authorColor: row.author_color || '#64748b',
    title: row.title || '',
    content: row.content || '',
    color: normalizeColor(row.color),
    pinned: Boolean(row.pinned),
    created_at: row.created_at,
    createdAt: row.created_at,
    updated_at: row.updated_at,
    updatedAt: row.updated_at,
  };
}

const BASE_SELECT = `
  SELECT
    n.*,
    p.name AS project_name,
    COALESCE(NULLIF(n.author_name, ''), u.name, 'Bilinmeyen') AS resolved_author_name,
    u.avatar_color AS author_color
  FROM sticky_notes n
  LEFT JOIN projects p ON p.id = n.project_id
  LEFT JOIN users u ON u.id = n.author_id
`;

export function createStickyNotesRepo(db) {
  const getByIdStmt = db.prepare(`${BASE_SELECT} WHERE n.id = ?`);
  const insertStmt = db.prepare(`
    INSERT INTO sticky_notes (
      id, project_id, author_id, author_name, title, content, color, pinned, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const updateStmt = db.prepare(`
    UPDATE sticky_notes
    SET project_id = ?, title = ?, content = ?, color = ?, pinned = ?, updated_at = ?
    WHERE id = ?
  `);
  const deleteStmt = db.prepare(`DELETE FROM sticky_notes WHERE id = ?`);

  function list({ color = null, projectId = null, q = null } = {}) {
    const clauses = [];
    const params = [];
    if (color && STICKY_NOTE_COLORS.includes(String(color).toLowerCase())) {
      clauses.push('n.color = ?');
      params.push(String(color).toLowerCase());
    }
    if (projectId) {
      clauses.push('n.project_id = ?');
      params.push(projectId);
    }
    if (q && String(q).trim()) {
      const like = `%${String(q).trim()}%`;
      clauses.push('(n.title LIKE ? OR n.content LIKE ? OR n.author_name LIKE ?)');
      params.push(like, like, like);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const stmt = db.prepare(`
      ${BASE_SELECT}
      ${where}
      ORDER BY n.pinned DESC, n.updated_at DESC, n.created_at DESC
    `);
    return stmt.all(...params).map(mapRow);
  }

  function getById(id) {
    if (!id) return null;
    return mapRow(getByIdStmt.get(id));
  }

  function create({
    id = null,
    projectId = null,
    authorId = null,
    authorName = '',
    title = '',
    content,
    color = 'amber',
    pinned = false,
    createdAt = null,
  }) {
    const cleanContent = String(content ?? '').trim();
    const cleanTitle = String(title ?? '').trim();
    if (!cleanContent && !cleanTitle) {
      throw new Error('Not içeriği veya başlık zorunludur.');
    }
    const noteId = id || `stk_${crypto.randomUUID().slice(0, 12)}`;
    const timestamp = createdAt || nowIso();
    insertStmt.run(
      noteId,
      projectId || null,
      authorId || null,
      String(authorName || '').trim(),
      cleanTitle,
      cleanContent || cleanTitle,
      normalizeColor(color),
      pinned ? 1 : 0,
      timestamp,
      timestamp
    );
    return getById(noteId);
  }

  function update(id, patch = {}) {
    const existing = getById(id);
    if (!existing) return null;
    const nextProjectId = patch.projectId !== undefined ? patch.projectId || null : existing.project_id;
    const nextTitle = patch.title !== undefined ? String(patch.title).trim() : existing.title;
    const nextContent = patch.content !== undefined ? String(patch.content).trim() : existing.content;
    if (!nextContent && !nextTitle) {
      throw new Error('Not içeriği boş olamaz.');
    }
    const nextColor = patch.color !== undefined ? normalizeColor(patch.color) : existing.color;
    const nextPinned = patch.pinned !== undefined ? (patch.pinned ? 1 : 0) : existing.pinned ? 1 : 0;

    updateStmt.run(
      nextProjectId,
      nextTitle,
      nextContent || nextTitle,
      nextColor,
      nextPinned,
      nowIso(),
      id
    );
    return getById(id);
  }

  function remove(id) {
    const res = deleteStmt.run(id);
    return res.changes > 0;
  }

  return {
    list,
    getById,
    create,
    update,
    delete: remove,
  };
}
