export const state = {
  user: null,
  config: null,
  driveStatus: null,
  sseStatus: 'disconnected',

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
  driveFolderConfigured: true,
  driveWarning: null,
  driveMode: 'mock',
  driveError: null,
  driveLoading: false,
  projectLogs: [],

  agendaTasks: [],
  agendaLoading: false,
  agendaFilterProject: '',
  agendaFilterAssignee: '',
  agendaFilterStatus: '',

  workspaceLogs: [],
  logFilterProject: '',
  logFilterEntity: '',
};
