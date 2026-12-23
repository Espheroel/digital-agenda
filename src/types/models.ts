export type ProjectStatus = 'idea' | 'active' | 'done';
export type IdeaStatus = 'review' | 'approved' | 'archive';
export type TaskStatus = 'todo' | 'doing' | 'done';
export type TaskPriority = 'DUSUK' | 'ORTA' | 'YUKSEK';

export type CoreActivityAction = 'list' | 'upload' | 'update' | 'idea_create';
export type ActivityAction =
  | CoreActivityAction
  | 'idea_update'
  | 'idea_comment'
  | 'idea_delete'
  | 'task_create'
  | 'task_update'
  | 'task_delete'
  | 'project_create'
  | 'project_update'
  | 'project_delete'
  | 'drive_download'
  | 'drive_retry'
  | 'drive_error'
  | 'user_register'
  | 'user_login';

export interface Project {
  id: string;
  name: string;
  description: string;
  status: ProjectStatus;
  drive_folder_id: string;
  driveFolderId: string;
  updated_at: string;
  updatedAt: string;
  created_at?: string;
  createdAt?: string;
  created_by?: string | null;
  idea_count?: number;
  approved_idea_count?: number;
  open_task_count?: number;
  done_task_count?: number;
}

export interface IdeaComment {
  id: string;
  idea_id: string;
  ideaId: string;
  author_id: string | null;
  author_name: string;
  authorName: string;
  authorColor?: string;
  body: string;
  created_at: string;
  createdAt: string;
}

export interface Idea {
  id: string;
  project_id: string;
  projectId: string;
  author_name: string;
  authorName: string;
  author_id?: string | null;
  authorColor?: string;
  title: string;
  content: string;
  description: string;
  status: IdeaStatus;
  tags: string[];
  comments: IdeaComment[];
  created_at: string;
  createdAt: string;
  updated_at: string;
  updatedAt: string;
}

export interface Task {
  id: string;
  project_id: string;
  projectId: string;
  project_name?: string | null;
  projectName?: string | null;
  title: string;
  description: string;
  assignee: string;
  assigneeName: string;
  assignee_id?: string | null;
  assigneeId?: string | null;
  due_date: string | null;
  dueDate: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  created_at: string;
  createdAt: string;
  updated_at: string;
  updatedAt: string;
}

export interface ActivityLog {
  id: string;
  project_id: string | null;
  projectId: string | null;
  projectName?: string | null;
  actor_name: string;
  actorName: string;
  action: ActivityAction;
  drive_file_id: string | null;
  driveFileId: string | null;
  meta: Record<string, unknown>;
  metadata: Record<string, unknown>;
  summary: string;
  entity_type: string;
  entityType: string;
  entity_id?: string | null;
  created_at: string;
  createdAt: string;
}

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  modifiedTime: string;
  createdTime: string;
  webViewLink: string | null;
  versionLabel: string;
  versionNumber: number;
  revision: string | null;
  description: string;
  note: string;
  parents: string[];
  driver: 'google_drive_v3' | 'mock_local_drive';
}

export type DriveMode = 'live' | 'mock' | 'mock_fallback';

export interface DriveListResponse {
  projectId: string;
  driveFolderId: string;
  files: DriveFile[];
  folderConfigured: boolean;
  fromCache: boolean;
  mode: DriveMode;
  configured: boolean;
  warning: string | null;
}

export interface DriveMutationResponse {
  file: DriveFile;
  mode: DriveMode;
  configured: boolean;
  warning: string | null;
}

export interface DriveStatusResponse {
  mode: DriveMode;
  requestedMode: 'live' | 'mock';
  authType: 'oauth2' | 'mock';
  configured: boolean;
  oauthClientConfigured: boolean;
  hasRefreshToken: boolean;
  hasPersistedToken: boolean;
  hasSessionToken: boolean;
  connectedEmail: string | null;
  grantedScopes: string | null;
  clientIdMasked: string | null;
  credentialsSource: string | null;
  authError: string | null;
  warning: string | null;
  supportsAllDrives: boolean;
  rootFolderId: string;
  maxUploadMb: number;
  allowedMimeTypes: string[];
  listCacheTtlMs: number;
  cachedFolderCount: number;
  quota: {
    limitPerMinute: number;
    usedInLastMinute: number;
    remainingInLastMinute: number;
  };
  telemetry: {
    totalCalls: number;
    totalRetries: number;
    totalErrors: number;
    cacheHits: number;
    lastError: { code: string; message: string; at: string } | null;
  };
}
