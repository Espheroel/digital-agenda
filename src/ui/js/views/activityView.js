import { escapeHtml, formatDateTime, getActionBadge } from '../utils.js';

export function renderActivityView(container, { state, actions }) {
  const ds = state.driveStatus;

  container.innerHTML = `
    <div class="stats-row">
      <div class="stat-card">
        <div class="stat-label">Drive Modu</div>
        <div class="stat-value" style="font-size:18px;">
          ${
            ds
              ? escapeHtml(
                  ds.mode === 'live'
                    ? 'Canlı API v3'
                    : ds.mode === 'mock_fallback'
                      ? 'Mock Fallback'
                      : 'Mock Yerel'
                )
              : '—'
          }
        </div>
        <div style="font-size:11px; color:var(--text-subtle); margin-top:4px;">
          ${
            ds?.connectedEmail
              ? escapeHtml(`Bağlı: ${ds.connectedEmail}`)
              : ds?.clientIdMasked
                ? escapeHtml(`OAuth 2.0: ${ds.clientIdMasked}`)
                : ds?.credentialsSource
                  ? escapeHtml(ds.credentialsSource)
                  : 'OAuth 2.0 sadece backend üzerinde'
          }
        </div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Dakikalık Kota Kullanımı</div>
        <div class="stat-value">${ds ? `${ds.quota.usedInLastMinute} / ${ds.quota.limitPerMinute}` : '—'}</div>
        <div style="font-size:11px; color:var(--text-subtle); margin-top:4px;">Kalan: ${ds ? ds.quota.remainingInLastMinute : '—'} istek</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Toplam Drive Çağrısı</div>
        <div class="stat-value">${ds ? ds.telemetry.totalCalls : 0}</div>
        <div style="font-size:11px; color:var(--text-subtle); margin-top:4px;">Önbellek isabeti: ${ds ? ds.telemetry.cacheHits : 0}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Yeniden Deneme / Hata</div>
        <div class="stat-value">${ds ? `${ds.telemetry.totalRetries} / ${ds.telemetry.totalErrors}` : '0 / 0'}</div>
        <div style="font-size:11px; color:var(--text-subtle); margin-top:4px;">Üstel backoff + Retry-After aktif</div>
      </div>
    </div>

    ${
      ds?.warning
        ? `<div class="warning-banner"><strong>Drive Durumu:</strong> ${escapeHtml(ds.warning)} ${
            ds.oauthClientConfigured && !ds.configured
              ? `<a href="/api/auth/login" class="btn btn-secondary btn-sm" style="margin-left:8px;">Google Drive ile Bağlan (OAuth 2.0)</a>`
              : ''
          }</div>`
        : ''
    }

    <div class="toolbar">
      <div class="toolbar-group">
        <select id="log-project" class="select" style="width:190px;">
          <option value="">Tüm Projeler</option>
          ${state.projects
            .map(
              (p) =>
                `<option value="${escapeHtml(p.id)}" ${
                  state.logFilterProject === p.id ? 'selected' : ''
                }>${escapeHtml(p.name)}</option>`
            )
            .join('')}
        </select>
        <select id="log-entity" class="select" style="width:180px;">
          <option value="">Tüm Kayıt Tipleri</option>
          <option value="drive_file" ${state.logFilterEntity === 'drive_file' ? 'selected' : ''}>Drive Dosyaları</option>
          <option value="drive_folder" ${state.logFilterEntity === 'drive_folder' ? 'selected' : ''}>Drive Klasörleri</option>
          <option value="project" ${state.logFilterEntity === 'project' ? 'selected' : ''}>Projeler</option>
          <option value="idea" ${state.logFilterEntity === 'idea' ? 'selected' : ''}>Fikirler</option>
          <option value="task" ${state.logFilterEntity === 'task' ? 'selected' : ''}>Görevler</option>
          <option value="user" ${state.logFilterEntity === 'user' ? 'selected' : ''}>Kullanıcılar</option>
        </select>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" id="btn-logs-refresh">Yenile</button>
    </div>

    ${
      state.workspaceLogs.length === 0
        ? `<div class="empty-state">Kriterlere uygun işlem kaydı bulunamadı.</div>`
        : `
          <div class="activity-list">
            ${state.workspaceLogs
              .map((log) => {
                const fileId = log.drive_file_id || log.driveFileId;
                const metaObj = log.meta || log.metadata || {};
                return `
                  <div class="activity-item">
                    <div class="activity-item-left">
                      <span class="badge ${getActionBadge(log.action)}">${escapeHtml(log.action)}</span>
                      <div>
                        <div class="activity-summary">${escapeHtml(log.summary)}</div>
                        <div class="activity-meta">
                          <strong>${escapeHtml(log.actor_name || log.actorName)}</strong>
                          ${log.projectName ? ` · ${escapeHtml(log.projectName)}` : ''}
                          · ${escapeHtml(formatDateTime(log.created_at || log.createdAt))}
                          ${
                            fileId
                              ? ` · <span class="mono">drive_file_id: ${escapeHtml(fileId)}</span>`
                              : ''
                          }
                          ${
                            metaObj.fileName
                              ? ` · <span class="mono">${escapeHtml(metaObj.fileName)}</span>`
                              : ''
                          }
                          ${
                            metaObj.errorCode
                              ? ` · <span class="mono" style="color:var(--danger);">${escapeHtml(
                                  metaObj.errorCode
                                )}</span>`
                              : ''
                          }
                        </div>
                      </div>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        `
    }
  `;

  container.querySelector('#log-project').addEventListener('change', (e) => {
    state.logFilterProject = e.target.value;
    actions.loadWorkspaceLogs();
  });
  container.querySelector('#log-entity').addEventListener('change', (e) => {
    state.logFilterEntity = e.target.value;
    actions.loadWorkspaceLogs();
  });
  container.querySelector('#btn-logs-refresh').addEventListener('click', () => {
    actions.refreshDriveStatus();
    actions.loadWorkspaceLogs();
  });
}
