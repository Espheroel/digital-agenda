export const state = {
  user: null,
  config: null,
  driveStatus: null,
  sseStatus: 'disconnected',
  theme: 'light', // 'light' | 'dark'

  route: 'projects', // 'projects' | 'project-detail' | 'agenda' | 'activity'
  selectedProjectId: null,
  detailTab: 'ideas', // 'ideas' | 'tasks' | 'drive'

  team: [],
  projects: [],
  projectsLoading: false,
  projectFilterStatus: '',
  projectFilterQuery: '',

  currentProject: null,
  ideas: [],
  ideaFilterStatus: '',
  projectTasks: [],
  driveFiles: [],
  driveSearchQuery: '',
  driveFolderConfigured: true,
  driveWarning: null,
  driveMode: 'mock',
  driveError: null,
  driveLoading: false,
  projectLogs: [],

  agendaTasks: [],
  agendaLoading: false,
  agendaViewMode: 'list', // 'list' | 'calendar'
  agendaCalendarMonth: '', // 'YYYY-MM'
  agendaFocusMode: 'all', // 'all' | 'mine' | 'today' | 'open'
  agendaFilterProject: '',
  agendaFilterAssignee: '',
  agendaFilterStatus: '',

  workspaceLogs: [],
  logFilterProject: '',
  logFilterEntity: '',

  stickyNotes: [],
  stickyNotesLoading: false,
  stickyFilterColor: '',
  stickyFilterQuery: '',
  stickyDraftColor: 'amber',
};
