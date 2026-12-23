import { escapeHtml } from './utils.js';

export function createCommandPaletteController(rootEl, { state, actions, sidepeek, toggleTheme, toast }) {
  let isOpen = false;
  let query = '';
  let activeIndex = 0;

  function buildItems() {
    const items = [];

    items.push({
      group: 'Hızlı Eylemler',
      title: state.theme === 'dark' ? 'Aydınlık Temaya Geç (Light Mode)' : 'Karanlık Temaya Geç (Dark Mode)',
      sub: 'Görünüm',
      run: () => toggleTheme(),
    });
    items.push({
      group: 'Hızlı Eylemler',
      title: 'Projeler Listesine Git',
      sub: 'Gezinme',
      run: () => actions.navigate('projects'),
    });
    items.push({
      group: 'Hızlı Eylemler',
      title: 'Fikir Panosu (Sticky Notes)',
      sub: 'Hızlı yapışkan not ekle',
      run: () => actions.navigate('notes'),
    });
    items.push({
      group: 'Hızlı Eylemler',
      title: 'Görev & Ajanda Görünümüne Git',
      sub: 'Gezinme',
      run: () => actions.navigate('agenda'),
    });
    items.push({
      group: 'Hızlı Eylemler',
      title: 'Bana Atanan Görevlere Odaklan',
      sub: 'Ajanda',
      run: () => {
        state.agendaFocusMode = 'mine';
        actions.navigate('agenda');
      },
    });
    items.push({
      group: 'Hızlı Eylemler',
      title: 'Aktivite Kayıtları & Drive Kota',
      sub: 'Gezinme',
      run: () => actions.navigate('activity'),
    });

    if (state.route === 'project-detail' && state.currentProject) {
      items.push({
        group: `Aktif Proje: ${state.currentProject.name}`,
        title: 'Fikirler Sekmesine Geç',
        sub: `${state.ideas.length} fikir`,
        run: () => actions.switchDetailTab('ideas'),
      });
      items.push({
        group: `Aktif Proje: ${state.currentProject.name}`,
        title: 'Görevler (Kanban) Sekmesine Geç',
        sub: `${state.projectTasks.length} görev`,
        run: () => actions.switchDetailTab('tasks'),
      });
      items.push({
        group: `Aktif Proje: ${state.currentProject.name}`,
        title: 'Drive Dosyaları Sekmesine Geç',
        sub: `${state.driveFiles.length} dosya`,
        run: () => actions.switchDetailTab('drive'),
      });
    }

    if (state.driveStatus?.oauthClientConfigured && !state.driveStatus?.configured) {
      items.push({
        group: 'Hızlı Eylemler',
        title: 'Google Drive ile Bağlan (OAuth 2.0)',
        sub: 'Drive',
        run: () => {
          window.location.href = '/api/auth/login';
        },
      });
    }

    for (const p of state.projects || []) {
      items.push({
        group: 'Projeler',
        title: p.name,
        sub: p.drive_folder_id || p.driveFolderId || 'Drive tanımsız',
        run: () => actions.openProject(p.id),
      });
    }

    const seenTasks = new Set();
    for (const t of [...(state.projectTasks || []), ...(state.agendaTasks || [])]) {
      if (seenTasks.has(t.id)) continue;
      seenTasks.add(t.id);
      items.push({
        group: 'Görevler',
        title: t.title,
        sub: `${t.assignee || t.assigneeName || 'Atanmamış'} · ${t.status}`,
        run: () => sidepeek.openTask(t, { state, actions, toast }),
      });
    }

    for (const idea of state.ideas || []) {
      items.push({
        group: 'Fikirler',
        title: idea.title,
        sub: `${idea.author_name || idea.authorName || ''} · ${idea.status}`,
        run: () => sidepeek.openIdea(idea, { state, actions, toast }),
      });
    }

    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 14);
    return items
      .filter((item) => `${item.title} ${item.sub} ${item.group}`.toLowerCase().includes(q))
      .slice(0, 18);
  }

  function close() {
    isOpen = false;
    query = '';
    activeIndex = 0;
    rootEl.innerHTML = '';
  }

  function renderList(filtered) {
    const listEl = rootEl.querySelector('#cmdk-list');
    if (!listEl) return;
    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="empty-state" style="padding:24px; border:none;">Eşleşen sonuç bulunamadı.</div>`;
      return;
    }

    let html = '';
    let lastGroup = '';
    filtered.forEach((item, idx) => {
      if (item.group !== lastGroup) {
        lastGroup = item.group;
        html += `<div class="cmdk-group-label">${escapeHtml(item.group)}</div>`;
      }
      html += `
        <button type="button" class="cmdk-item ${idx === activeIndex ? 'active' : ''}" data-cmdk-idx="${idx}">
          <span>${escapeHtml(item.title)}</span>
          <span class="cmdk-item-sub">${escapeHtml(item.sub)}</span>
        </button>
      `;
    });
    listEl.innerHTML = html;

    listEl.querySelectorAll('[data-cmdk-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = filtered[Number(btn.dataset.cmdkIdx)];
        close();
        picked?.run();
      });
    });
  }

  function open() {
    if (!state.user) return;
    isOpen = true;
    query = '';
    activeIndex = 0;

    rootEl.innerHTML = `
      <div class="cmdk-backdrop" id="cmdk-backdrop">
        <div class="cmdk-dialog" role="dialog" aria-modal="true" aria-label="Hızlı Komut Paleti">
          <div class="cmdk-input-wrap">
            <span style="color:var(--text-subtle);">⌘</span>
            <input id="cmdk-input" class="cmdk-input" placeholder="Proje, görev, fikir ara veya eylem seç…" autocomplete="off" />
            <span class="kbd">ESC</span>
          </div>
          <div class="cmdk-list" id="cmdk-list"></div>
          <div class="cmdk-foot">
            <span>↑↓ Gezin · ↵ Seç · Esc Kapat</span>
            <span>Dijital Ajanda Komut Paleti</span>
          </div>
        </div>
      </div>
    `;

    const backdrop = rootEl.querySelector('#cmdk-backdrop');
    backdrop.addEventListener('click', (evt) => {
      if (evt.target === backdrop) close();
    });

    const input = rootEl.querySelector('#cmdk-input');
    let filtered = buildItems();
    renderList(filtered);
    input.focus();

    input.addEventListener('input', () => {
      query = input.value;
      activeIndex = 0;
      filtered = buildItems();
      renderList(filtered);
    });

    input.addEventListener('keydown', (evt) => {
      if (evt.key === 'Escape') {
        evt.preventDefault();
        close();
      } else if (evt.key === 'ArrowDown') {
        evt.preventDefault();
        if (filtered.length > 0) {
          activeIndex = (activeIndex + 1) % filtered.length;
          renderList(filtered);
        }
      } else if (evt.key === 'ArrowUp') {
        evt.preventDefault();
        if (filtered.length > 0) {
          activeIndex = (activeIndex - 1 + filtered.length) % filtered.length;
          renderList(filtered);
        }
      } else if (evt.key === 'Enter') {
        evt.preventDefault();
        const picked = filtered[activeIndex];
        if (picked) {
          close();
          picked.run();
        }
      }
    });
  }

  document.addEventListener('keydown', (evt) => {
    if ((evt.ctrlKey || evt.metaKey) && evt.key.toLowerCase() === 'k') {
      evt.preventDefault();
      if (isOpen) close();
      else open();
    }
  });

  return { open, close };
}
