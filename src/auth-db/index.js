import { openDatabase } from './db.js';
import { createAuthService } from './auth.js';
import { createActivityLogsRepo } from './repositories/activityLogsRepo.js';
import { createProjectsRepo } from './repositories/projectsRepo.js';
import { createIdeasRepo } from './repositories/ideasRepo.js';
import { createTasksRepo } from './repositories/tasksRepo.js';
import { createStickyNotesRepo } from './repositories/stickyNotesRepo.js';
import { createOAuthTokensRepo } from './repositories/oauthTokensRepo.js';
import { createSupabaseAuthDb } from './supabaseStore.js';

export function createAuthDb(config, existingDb = null) {
  if (!existingDb && config.dbProvider === 'supabase') {
    return createSupabaseAuthDb(config);
  }

  const ownsDb = !existingDb;
  const db = existingDb || openDatabase(config.dbPath);

  const auth = createAuthService(db, config);
  const activityLogs = createActivityLogsRepo(db);
  const projects = createProjectsRepo(db);
  const ideas = createIdeasRepo(db);
  const tasks = createTasksRepo(db);
  const stickyNotes = createStickyNotesRepo(db);
  const oauthTokens = createOAuthTokensRepo(
    db,
    config.oauthTokenEncryptionKey || config.sessionSecret
  );

  return {
    db,
    provider: 'sqlite',
    auth,
    activityLogs,
    projects,
    ideas,
    tasks,
    stickyNotes,
    oauthTokens,
    async init() {},
    close() {
      if (ownsDb) {
        db.close();
      }
    },
  };
}

export {
  PROJECT_STATUSES,
  IDEA_STATUSES,
  TASK_STATUSES,
  TASK_PRIORITIES,
  CORE_ACTIVITY_ACTIONS,
  normalizeProjectStatus,
  normalizeIdeaStatus,
  normalizeTaskStatus,
} from './schema.js';
export {
  SESSION_COOKIE_NAME,
  AuthError,
  parseCookies,
  shouldUseSecureCookie,
  buildSessionCookie,
  buildClearSessionCookie,
} from './auth.js';
export { createSupabaseAuthDb } from './supabaseStore.js';
