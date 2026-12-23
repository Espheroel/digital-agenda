import crypto from 'node:crypto';
import { nowIso } from '../db.js';
import { normalizeIdeaStatus } from '../schema.js';

function normalizeTags(tags) {
  if (Array.isArray(tags)) {
    return [...new Set(tags.map((t) => String(t).trim()).filter(Boolean))].slice(0, 8);
  }
  if (typeof tags === 'string') {
    return [...new Set(tags.split(',').map((t) => t.trim()).filter(Boolean))].slice(0, 8);
  }
  return [];
}

function mapComment(row) {
  return {
    id: row.id,
    idea_id: row.idea_id,
    ideaId: row.idea_id,
    author_id: row.author_id,
    authorId: row.author_id,
    author_name: row.author_name || 'Bilinmeyen',
    authorName: row.author_name || 'Bilinmeyen',
    authorColor: row.author_color || '#64748b',
    body: row.body,
    created_at: row.created_at,
    createdAt: row.created_at,
  };
}

function mapIdea(row, comments = [], voterIds = []) {
  if (!row) return null;
  let tags = [];
  try {
    tags = JSON.parse(row.tags_json || '[]');
  } catch {
    tags = [];
  }
  const authorName = row.resolved_author_name || row.author_name || 'Bilinmeyen';
  const content = row.content || row.description || '';
  const status = normalizeIdeaStatus(row.status, 'review') || 'review';
  return {
    id: row.id,
    project_id: row.project_id,
    projectId: row.project_id,
    title: row.title,
    content,
    description: content,
    status,
    tags,
    author_id: row.author_id,
    authorId: row.author_id,
    author_name: authorName,
    authorName,
    authorColor: row.author_color || '#64748b',
    vote_count: voterIds.length,
    voteCount: voterIds.length,
    voter_ids: voterIds,
    voterIds,
    comments,
    created_at: row.created_at,
    createdAt: row.created_at,
    updated_at: row.updated_at,
    updatedAt: row.updated_at,
  };
}

const IDEA_SELECT = `
  SELECT
    i.*,
    COALESCE(NULLIF(i.author_name, ''), u.name, 'Bilinmeyen') AS resolved_author_name,
    u.avatar_color AS author_color
  FROM ideas i
  LEFT JOIN users u ON u.id = i.author_id
`;

export function createIdeasRepo(db) {
  const getByIdStmt = db.prepare(`${IDEA_SELECT} WHERE i.id = ?`);

  const commentsByIdeaStmt = db.prepare(`
    SELECT c.*, u.name AS author_name, u.avatar_color AS author_color
    FROM idea_comments c
    LEFT JOIN users u ON u.id = c.author_id
    WHERE c.idea_id = ?
    ORDER BY c.created_at ASC, c.rowid ASC
  `);

  const insertIdeaStmt = db.prepare(`
    INSERT INTO ideas (
      id, project_id, author_name, title, content, description,
      status, tags_json, author_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const updateIdeaStmt = db.prepare(`
    UPDATE ideas
    SET title = ?, content = ?, description = ?, status = ?, tags_json = ?, updated_at = ?
    WHERE id = ?
  `);

  const deleteIdeaStmt = db.prepare(`DELETE FROM ideas WHERE id = ?`);

  const insertCommentStmt = db.prepare(`
    INSERT INTO idea_comments (id, idea_id, author_id, body, created_at)
    VALUES (?, ?, ?, ?, ?)
  `);

  const getCommentStmt = db.prepare(`
    SELECT c.*, u.name AS author_name, u.avatar_color AS author_color
    FROM idea_comments c
    LEFT JOIN users u ON u.id = c.author_id
    WHERE c.id = ?
  `);

  const touchIdeaStmt = db.prepare(`UPDATE ideas SET updated_at = ? WHERE id = ?`);

  const votesByIdeaStmt = db.prepare(`SELECT user_id FROM idea_votes WHERE idea_id = ?`);
  const hasVoteStmt = db.prepare(`SELECT 1 AS ok FROM idea_votes WHERE idea_id = ? AND user_id = ?`);
  const insertVoteStmt = db.prepare(
    `INSERT OR IGNORE INTO idea_votes (idea_id, user_id, created_at) VALUES (?, ?, ?)`
  );
  const deleteVoteStmt = db.prepare(`DELETE FROM idea_votes WHERE idea_id = ? AND user_id = ?`);

  function getById(ideaId) {
    if (!ideaId) return null;
    const row = getByIdStmt.get(ideaId);
    if (!row) return null;
    const comments = commentsByIdeaStmt.all(ideaId).map(mapComment);
    const voterIds = votesByIdeaStmt.all(ideaId).map((v) => v.user_id);
    return mapIdea(row, comments, voterIds);
  }

  function listByProject(projectId, { status = null } = {}) {
    const clauses = ['i.project_id = ?'];
    const params = [projectId];

    if (status) {
      const normalized = normalizeIdeaStatus(status, null);
      if (normalized) {
        clauses.push('i.status = ?');
        params.push(normalized);
      }
    }

    const ideasStmt = db.prepare(`
      ${IDEA_SELECT}
      WHERE ${clauses.join(' AND ')}
      ORDER BY i.created_at DESC, i.updated_at DESC
    `);

    const rows = ideasStmt.all(...params);
    if (!rows.length) return [];

    const placeholders = rows.map(() => '?').join(',');
    const allCommentsStmt = db.prepare(`
      SELECT c.*, u.name AS author_name, u.avatar_color AS author_color
      FROM idea_comments c
      LEFT JOIN users u ON u.id = c.author_id
      WHERE c.idea_id IN (${placeholders})
      ORDER BY c.created_at ASC, c.rowid ASC
    `);
    const commentRows = allCommentsStmt.all(...rows.map((r) => r.id));
    const grouped = new Map();
    for (const c of commentRows) {
      if (!grouped.has(c.idea_id)) grouped.set(c.idea_id, []);
      grouped.get(c.idea_id).push(mapComment(c));
    }

    const allVotesStmt = db.prepare(`SELECT idea_id, user_id FROM idea_votes WHERE idea_id IN (${placeholders})`);
    const voteRows = allVotesStmt.all(...rows.map((r) => r.id));
    const votesByIdea = new Map();
    for (const v of voteRows) {
      if (!votesByIdea.has(v.idea_id)) votesByIdea.set(v.idea_id, []);
      votesByIdea.get(v.idea_id).push(v.user_id);
    }

    return rows.map((row) => mapIdea(row, grouped.get(row.id) || [], votesByIdea.get(row.id) || []));
  }

  function create({
    id = null,
    projectId,
    title,
    content = null,
    description = '',
    status = 'review',
    tags = [],
    authorId = null,
    authorName = '',
    createdAt = null,
  }) {
    const cleanTitle = String(title ?? '').trim();
    if (!cleanTitle) {
      throw new Error('Fikir başlığı zorunludur.');
    }
    const cleanContent = String(content ?? description ?? '').trim();
    const cleanStatus = normalizeIdeaStatus(status, 'review') || 'review';
    const ideaId = id || `ide_${crypto.randomUUID().slice(0, 12)}`;
    const timestamp = createdAt || nowIso();

    insertIdeaStmt.run(
      ideaId,
      projectId,
      String(authorName || '').trim(),
      cleanTitle,
      cleanContent,
      cleanContent,
      cleanStatus,
      JSON.stringify(normalizeTags(tags)),
      authorId || null,
      timestamp,
      timestamp
    );
    return getById(ideaId);
  }

  function update(ideaId, patch = {}) {
    const existing = getById(ideaId);
    if (!existing) return null;

    const nextTitle = patch.title !== undefined ? String(patch.title).trim() : existing.title;
    if (!nextTitle) {
      throw new Error('Fikir başlığı boş olamaz.');
    }
    const nextContent =
      patch.content !== undefined || patch.description !== undefined
        ? String(patch.content ?? patch.description ?? '').trim()
        : existing.content;
    const nextStatus =
      patch.status !== undefined
        ? normalizeIdeaStatus(patch.status, null) || existing.status
        : existing.status;
    const nextTags = patch.tags !== undefined ? normalizeTags(patch.tags) : existing.tags;

    updateIdeaStmt.run(
      nextTitle,
      nextContent,
      nextContent,
      nextStatus,
      JSON.stringify(nextTags),
      nowIso(),
      ideaId
    );
    return getById(ideaId);
  }

  function remove(ideaId) {
    const result = deleteIdeaStmt.run(ideaId);
    return result.changes > 0;
  }

  function addComment({ id = null, ideaId, authorId = null, body, createdAt = null }) {
    const cleanBody = String(body ?? '').trim();
    if (!cleanBody) {
      throw new Error('Yorum metni boş olamaz.');
    }
    const existing = getByIdStmt.get(ideaId);
    if (!existing) return null;

    const commentId = id || `cmt_${crypto.randomUUID().slice(0, 12)}`;
    const timestamp = createdAt || nowIso();
    insertCommentStmt.run(commentId, ideaId, authorId || null, cleanBody, timestamp);
    touchIdeaStmt.run(timestamp, ideaId);
    return mapComment(getCommentStmt.get(commentId));
  }

  function toggleVote(ideaId, userId) {
    const existing = getByIdStmt.get(ideaId);
    if (!existing || !userId) return null;
    const already = hasVoteStmt.get(ideaId, userId);
    let voted = false;
    if (already) {
      deleteVoteStmt.run(ideaId, userId);
      voted = false;
    } else {
      insertVoteStmt.run(ideaId, userId, nowIso());
      voted = true;
    }
    const idea = getById(ideaId);
    return { idea, voted, voteCount: idea.voteCount };
  }

  return {
    listByProject,
    getById,
    create,
    update,
    delete: remove,
    addComment,
    toggleVote,
  };
}
