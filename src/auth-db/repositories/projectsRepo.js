import crypto from 'node:crypto';
import { nowIso } from '../db.js';
import { normalizeProjectStatus } from '../schema.js';

function mapRow(row) {
  if (!row) return null;
  const status = normalizeProjectStatus(row.status, 'active') || 'active';
  return {
    id: row.id,
    name: row.name,
    status,
    description: row.description,
    drive_folder_id: row.drive_folder_id,
    driveFolderId: row.drive_folder_id,
    created_by: row.created_by,
    createdBy: row.created_by,
    creatorName: row.creator_name || null,
    idea_count: Number(row.idea_count ?? 0),
    ideaCount: Number(row.idea_count ?? 0),
    approved_idea_count: Number(row.approved_idea_count ?? 0),
    approvedIdeaCount: Number(row.approved_idea_count ?? 0),
    open_task_count: Number(row.open_task_count ?? 0),
    openTaskCount: Number(row.open_task_count ?? 0),
    done_task_count: Number(row.done_task_count ?? 0),
    doneTaskCount: Number(row.done_task_count ?? 0),
    created_at: row.created_at,
    createdAt: row.created_at,
    updated_at: row.updated_at,
    updatedAt: row.updated_at,
  };
}

const BASE_SELECT = `
  SELECT
    p.*,
    u.name AS creator_name,
    (SELECT COUNT(*) FROM ideas i WHERE i.project_id = p.id) AS idea_count,
    (SELECT COUNT(*) FROM ideas i WHERE i.project_id = p.id AND i.status IN ('approved', 'ONAYLANDI')) AS approved_idea_count,
    (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status NOT IN ('done', 'TAMAMLANDI')) AS open_task_count,
    (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status IN ('done', 'TAMAMLANDI')) AS done_task_count
  FROM projects p
  LEFT JOIN users u ON u.id = p.created_by
`;

export function createProjectsRepo(db) {
  const getByIdStmt = db.prepare(`${BASE_SELECT} WHERE p.id = ?`);
  const insertStmt = db.prepare(`
    INSERT INTO projects (
      id, name, status, description, drive_folder_id, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const touchStmt = db.prepare(`UPDATE projects SET updated_at = ? WHERE id = ?`);
  const deleteStmt = db.prepare(`DELETE FROM projects WHERE id = ?`);

  function list({ status = null, q = null } = {}) {
    const clauses = [];
    const params = [];

    if (status) {
      const normalized = normalizeProjectStatus(status, null);
      if (normalized) {
        clauses.push('p.status = ?');
        params.push(normalized);
      }
    }
    if (q && String(q).trim()) {
      const like = `%${String(q).trim()}%`;
      clauses.push('(p.name LIKE ? OR p.description LIKE ? OR p.drive_folder_id LIKE ?)');
      params.push(like, like, like);
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const stmt = db.prepare(`${BASE_SELECT} ${where} ORDER BY p.updated_at DESC, p.created_at DESC`);
    return stmt.all(...params).map(mapRow);
  }

  function getById(id) {
    if (!id) return null;
    return mapRow(getByIdStmt.get(id));
  }

  function create({
    id = null,
    name,
    status = 'active',
    description = '',
    driveFolderId = '',
    drive_folder_id = null,
    createdBy = null,
    createdAt = null,
  }) {
    const cleanName = String(name ?? '').trim();
    if (!cleanName) {
      throw new Error('Proje adı zorunludur.');
    }
    const cleanStatus = normalizeProjectStatus(status, 'active') || 'active';
    const projectId = id || `prj_${crypto.randomUUID().slice(0, 12)}`;
    const timestamp = createdAt || nowIso();
    const folderId = String(drive_folder_id ?? driveFolderId ?? '').trim();

    insertStmt.run(
      projectId,
      cleanName,
      cleanStatus,
      String(description ?? '').trim(),
      folderId,
      createdBy || null,
      timestamp,
      timestamp
    );
    return getById(projectId);
  }

  function update(id, patch = {}) {
    const existing = getById(id);
    if (!existing) return null;

    const nextName = patch.name !== undefined ? String(patch.name).trim() : existing.name;
    if (!nextName) {
      throw new Error('Proje adı boş olamaz.');
    }
    const nextStatus =
      patch.status !== undefined
        ? normalizeProjectStatus(patch.status, null) || existing.status
        : existing.status;
    const nextDescription =
      patch.description !== undefined ? String(patch.description).trim() : existing.description;
    const nextDriveFolderId =
      patch.drive_folder_id !== undefined || patch.driveFolderId !== undefined
        ? String(patch.drive_folder_id ?? patch.driveFolderId ?? '').trim()
        : existing.drive_folder_id;

    const updatedAt = nowIso();
    const updateStmt = db.prepare(`
      UPDATE projects
      SET name = ?, status = ?, description = ?, drive_folder_id = ?, updated_at = ?
      WHERE id = ?
    `);
    updateStmt.run(nextName, nextStatus, nextDescription, nextDriveFolderId, updatedAt, id);
    return getById(id);
  }

  function touchUpdatedAt(id) {
    if (!id) return;
    touchStmt.run(nowIso(), id);
  }

  function remove(id) {
    const result = deleteStmt.run(id);
    return result.changes > 0;
  }

  return {
    list,
    getById,
    create,
    update,
    delete: remove,
    touchUpdatedAt,
  };
}
