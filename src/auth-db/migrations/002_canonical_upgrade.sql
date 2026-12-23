-- Canonical status & action normalization for existing SQLite databases

UPDATE projects SET status = 'idea'   WHERE status = 'PLANLANDI';
UPDATE projects SET status = 'active' WHERE status IN ('AKTIF', 'BEKLEMEDE');
UPDATE projects SET status = 'done'   WHERE status = 'TAMAMLANDI';

UPDATE ideas SET status = 'review'   WHERE status = 'DEGERLENDIRILECEK';
UPDATE ideas SET status = 'approved' WHERE status = 'ONAYLANDI';
UPDATE ideas SET status = 'archive'  WHERE status = 'ARSIV';

UPDATE ideas
SET content = description
WHERE (content IS NULL OR content = '') AND description IS NOT NULL AND description != '';

UPDATE ideas
SET author_name = COALESCE((SELECT u.name FROM users u WHERE u.id = ideas.author_id), 'Bilinmeyen')
WHERE author_name IS NULL OR author_name = '';

UPDATE tasks SET status = 'todo'  WHERE status = 'YAPILACAK';
UPDATE tasks SET status = 'doing' WHERE status = 'DEVAM_EDIYOR';
UPDATE tasks SET status = 'done'  WHERE status = 'TAMAMLANDI';

UPDATE tasks
SET assignee = COALESCE((SELECT u.name FROM users u WHERE u.id = tasks.assignee_id), '')
WHERE (assignee IS NULL OR assignee = '') AND assignee_id IS NOT NULL;

UPDATE activity_logs SET action = 'list'        WHERE action = 'DRIVE_FILES_LISTED';
UPDATE activity_logs SET action = 'upload'      WHERE action = 'DRIVE_FILE_UPLOADED';
UPDATE activity_logs SET action = 'update'      WHERE action = 'DRIVE_FILE_UPDATED';
UPDATE activity_logs SET action = 'idea_create' WHERE action = 'IDEA_CREATED';
UPDATE activity_logs SET action = 'idea_update' WHERE action IN ('IDEA_UPDATED', 'IDEA_STATUS_UPDATED');
UPDATE activity_logs SET action = 'idea_comment' WHERE action = 'IDEA_COMMENTED';
UPDATE activity_logs SET action = 'task_create' WHERE action = 'TASK_CREATED';
UPDATE activity_logs SET action = 'task_update' WHERE action IN ('TASK_UPDATED', 'TASK_STATUS_UPDATED');
UPDATE activity_logs SET action = 'project_create' WHERE action = 'PROJECT_CREATED';
UPDATE activity_logs SET action = 'project_update' WHERE action = 'PROJECT_UPDATED';
UPDATE activity_logs SET action = 'drive_download' WHERE action = 'DRIVE_FILE_DOWNLOADED';
UPDATE activity_logs SET action = 'drive_error' WHERE action = 'DRIVE_API_ERROR';

UPDATE activity_logs
SET meta = metadata_json
WHERE (meta IS NULL OR meta = '' OR meta = '{}')
  AND metadata_json IS NOT NULL
  AND metadata_json != ''
  AND metadata_json != '{}';

UPDATE activity_logs
SET drive_file_id = entity_id
WHERE (drive_file_id IS NULL OR drive_file_id = '')
  AND entity_type = 'drive_file'
  AND entity_id IS NOT NULL;
