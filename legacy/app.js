/* StellaTalk MVP
 * A small, dependency-free client application.  The public state is kept in
 * localStorage while connection secrets live only in the in-memory keyVault.
 */
(function (global) {
  'use strict';

  var STORAGE_KEY = 'stellatalk:mvp:v1';
  var state;
  var keyVault = Object.create(null);
  var streamTimers = Object.create(null);
  var streamResolvers = Object.create(null);
  var streamControllers = Object.create(null);
  var initialized = false;
  var modal;
  var toastTimer;

  var DEFAULT_STATE = {
    connections: [],
    personas: [
      {
        id: 'persona-stella',
        name: 'Stella',
        description: '温柔而清晰的协作伙伴',
        instructions: '用简洁、友好的中文帮助用户完成任务。',
        createdAt: now(),
        updatedAt: now()
      }
    ],
    conversations: [],
    messages: [],
    spaces: [],
    schedules: [],
    runs: [],
    settings: {
      activePage: 'chat',
      theme: 'light',
      enterToSend: true,
      defaultProvider: 'mock'
    }
  };

  function now() {
    return new Date().toISOString();
  }

  function uid(prefix) {
    var random = '';
    try {
      if (global.crypto && typeof global.crypto.randomUUID === 'function') {
        random = global.crypto.randomUUID();
      }
    } catch (ignore) { /* older browsers */ }
    if (!random) {
      random = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    }
    return (prefix ? prefix + '-' : '') + random;
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getStorage() {
    try {
      if (global.localStorage) return global.localStorage;
    } catch (ignore) { /* storage can be blocked in private browsing */ }
    return null;
  }

  function blankState() {
    return clone(DEFAULT_STATE);
  }

  function loadState() {
    var loaded = null;
    var storage = getStorage();
    if (storage) {
      try {
        loaded = JSON.parse(storage.getItem(STORAGE_KEY) || 'null');
      } catch (ignore) { loaded = null; }
    }
    var base = blankState();
    if (!loaded || typeof loaded !== 'object') return base;
    ['connections', 'personas', 'conversations', 'messages', 'spaces', 'schedules', 'runs'].forEach(function (key) {
      if (Array.isArray(loaded[key])) base[key] = loaded[key];
    });
    // Migrate old or hand-edited records without ever bringing plaintext
    // credentials into the public state object.
    base.connections = base.connections.map(function (connection) {
      var copy = Object.assign({}, connection);
      delete copy.secret;
      delete copy.apiKey;
      delete copy.token;
      delete copy.password;
      return copy;
    });
    if (loaded.settings && typeof loaded.settings === 'object') {
      base.settings = Object.assign({}, base.settings, loaded.settings);
    }
    return base;
  }

  function persist() {
    var storage = getStorage();
    if (!storage) return false;
    // state never contains secrets. This second pass protects against future
    // fields accidentally being added to a connection object.
    var safe = clone(state);
    safe.connections = safe.connections.map(function (connection) {
      var copy = Object.assign({}, connection);
      delete copy.secret;
      delete copy.apiKey;
      delete copy.token;
      delete copy.password;
      return copy;
    });
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(safe));
      return true;
    } catch (ignore) {
      return false;
    }
  }

  // Load once at module evaluation as well as during browser init. This lets
  // integrations inspect or mutate the store before DOMContentLoaded.
  state = loadState();

  function notify(message, type) {
    if (typeof document === 'undefined') return;
    var node = document.getElementById('toast');
    if (!node) return;
    node.textContent = message;
    node.dataset.type = type || 'info';
    node.classList.add('show', 'is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { node.classList.remove('show', 'is-visible'); }, 2800);
  }

  function findById(list, id) {
    return list.find(function (item) { return item.id === id; });
  }

  function getConversation(id) {
    return findById(state.conversations, id);
  }

  function getMessages(conversationId) {
    return state.messages
      .filter(function (message) { return message.conversationId === conversationId; })
      .sort(function (a, b) { return String(a.createdAt).localeCompare(String(b.createdAt)); });
  }

  function getViewRoot() {
    return document.getElementById('view-root') || document.querySelector('[data-view-root]');
  }

  function getModal() {
    return document.getElementById('global-modal') || document.querySelector('[data-modal]');
  }

  function ensureScaffold() {
    var root = getViewRoot();
    if (!root) {
      root = document.createElement('main');
      root.id = 'view-root';
      (document.getElementById('app-shell') || document.body).appendChild(root);
    }
    modal = getModal();
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'global-modal';
      document.body.appendChild(modal);
    }
    return root;
  }

  function setPage(page) {
    var valid = ['chat', 'spaces', 'tasks', 'schedules', 'settings'];
    state.settings.activePage = valid.indexOf(page) >= 0 ? page : 'chat';
    persist();
    render();
  }

  function renderNav() {
    document.querySelectorAll('[data-view]').forEach(function (button) {
      var active = button.dataset.view === state.settings.activePage ||
        (button.dataset.view === 'schedules' && state.settings.activePage === 'tasks') ||
        (button.dataset.view === 'tasks' && state.settings.activePage === 'schedules');
      button.classList.toggle('active', active);
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-current', active ? 'page' : 'false');
    });
    var labels = { chat: '聊天', spaces: '空间', tasks: '任务', schedules: '任务', settings: '设置' };
    var pageLabel = document.getElementById('page-label');
    if (pageLabel) pageLabel.textContent = labels[state.settings.activePage] || '聊天';
    var modelLabel = document.getElementById('header-model-label');
    if (modelLabel) {
      var activeConversation = getConversation(state.settings.activeConversationId);
      var activeConnection = activeConversation && activeConversation.connectionId ? findById(state.connections, activeConversation.connectionId) : null;
      modelLabel.textContent = activeConnection ? providerLabel(activeConnection) : 'StellaTalk';
    }
    var countNodes = {
      'connection-count': state.connections.length + ' 个连接',
      'chat-count': state.conversations.length,
      'space-count': state.spaces.length,
      'schedule-count': state.schedules.length
    };
    Object.keys(countNodes).forEach(function (id) { var node = document.getElementById(id); if (node) node.textContent = countNodes[id]; });
    renderSidebar();
  }

  function renderSidebar() {
    var root = document.getElementById('sidebar-conversations');
    if (!root) return;
    var queryNode = document.getElementById('conversation-search');
    var query = queryNode ? String(queryNode.value || '').trim().toLowerCase() : '';
    var conversations = state.conversations.filter(function (conversation) {
      return !query || String(conversation.title || '').toLowerCase().indexOf(query) >= 0;
    });
    root.innerHTML = conversations.slice().sort(function (a, b) { return String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)); }).map(function (conversation) {
      var active = state.settings.activeConversationId === conversation.id;
      var count = getMessages(conversation.id).length;
      return '<div class="conversation-item ' + (active ? 'is-active active' : '') + '"><button class="conversation-open" data-action="select-conversation" data-conversation-id="' + esc(conversation.id) + '"><span class="conversation-item__title">' + esc(conversation.title || '未命名对话') + '</span><span class="conversation-item__meta">' + esc(conversation.type === 'group' ? '群聊' : (count ? formatTime(conversation.updatedAt) : '新对话')) + '</span></button><button class="conversation-delete" data-action="delete-conversation" data-conversation-id="' + esc(conversation.id) + '" aria-label="删除对话">×</button></div>';
    }).join('') || '<p class="sidebar-empty">' + (query ? '没有匹配的对话' : '还没有对话，开始一次新的聊天吧。') + '</p>';
  }

  function render() {
    if (typeof document === 'undefined') return;
    var root = ensureScaffold();
    renderNav();
    document.documentElement.dataset.theme = state.settings.theme || 'light';
    var pages = {
      chat: renderChat,
      spaces: renderSpaces,
      tasks: renderTasks,
      schedules: renderTasks,
      settings: renderSettings
    };
    root.innerHTML = (pages[state.settings.activePage] || renderChat)();
    root.dataset.page = state.settings.activePage;
    decorateCompatibility(root);
  }

  // The host shell uses a compact visual vocabulary (btn, panel, bubble),
  // while the semantic classes above make the rendered markup self-describing.
  // Add both so the app remains usable with either style sheet.
  function decorateCompatibility(root) {
    root.querySelectorAll('.button').forEach(function (button) {
      button.classList.add('btn');
      if (button.classList.contains('button--primary')) button.classList.add('btn-primary');
      if (button.classList.contains('button--ghost')) button.classList.add('btn-quiet');
      if (button.classList.contains('button--danger')) button.classList.add('btn-danger');
      if (button.classList.contains('button--small')) button.classList.add('btn-sm');
    });
    root.querySelectorAll('.icon-button').forEach(function (button) { button.classList.add('icon-btn'); });
    root.querySelectorAll('.conversation-list').forEach(function (node) { node.classList.add('chat-sidebar'); });
    root.querySelectorAll('.conversation-item').forEach(function (node) { node.classList.add('chat-list-item'); if (node.classList.contains('is-active')) node.classList.add('active'); });
    root.querySelectorAll('.chat-panel').forEach(function (node) { node.classList.add('chat-main'); });
    root.querySelectorAll('.chat-header').forEach(function (node) { node.classList.add('chat-head'); });
    root.querySelectorAll('.message-list').forEach(function (node) { node.classList.add('messages'); });
    root.querySelectorAll('.message').forEach(function (node) {
      node.classList.add('message-row');
      if (node.classList.contains('message--user')) node.classList.add('user');
      if (node.classList.contains('message--assistant')) node.classList.add('assistant');
    });
    root.querySelectorAll('.message__meta').forEach(function (node) { node.classList.add('message-meta'); });
    root.querySelectorAll('.message__content').forEach(function (node) { node.classList.add('bubble', 'message-content'); });
    root.querySelectorAll('.entity-grid').forEach(function (node) { node.classList.add('list-grid'); });
    root.querySelectorAll('.entity-card').forEach(function (node) { node.classList.add('resource-card'); });
    root.querySelectorAll('.settings-grid').forEach(function (node) { node.classList.add('settings-layout'); });
    root.querySelectorAll('.settings-card').forEach(function (node) { node.classList.add('settings-section'); });
  }

  function renderChat() {
    var selectedId = state.settings.activeConversationId;
    var selected = getConversation(selectedId) || state.conversations[0];
    if (selected && selected.id !== selectedId) {
      state.settings.activeConversationId = selected.id;
      persist();
    }
    var messages = selected ? getMessages(selected.id).map(renderMessage).join('') : '';
    var connectionOptions = state.connections.map(function (connection) {
      return '<option value="' + esc(connection.id) + '" ' + (selected && selected.connectionId === connection.id ? 'selected' : '') + '>' + esc(connection.name) + '</option>';
    }).join('');
    var welcome = '<div class="chat-welcome"><div class="welcome-mark" aria-hidden="true"><svg viewBox="0 0 48 48" fill="none"><path d="M24 5.5 28.5 19.5 42.5 24l-14 4.5L24 42.5l-4.5-14L5.5 24l14-4.5Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" /><path d="m37 7 .9 2.8L41 11l-3.1 1.2L37 15l-1.2-2.8L32.7 11l3.1-1.2Z" stroke="currentColor" stroke-width="1.2" /></svg></div><span class="welcome-kicker">你的想法，值得继续</span><h1>今天，有什么新想法？</h1><p>把问题交给 Stella，让思考自然发生。</p></div>';
    var composer = '<div class="composer-dock"><form class="composer" data-form="send-message" data-conversation-id="' + esc(selected ? selected.id : '') + '"><div class="composer-wrap"><textarea name="content" rows="1" placeholder="给 Stella 发消息" aria-label="消息内容"></textarea><button class="send-button" type="submit" aria-label="发送消息"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h13M13 6l6 6-6 6" /></svg></button></div><div class="composer-toolbar"><div class="composer-left"><button class="composer-tool" type="button" data-action="new-conversation"><span>＋</span> 新对话</button><label class="composer-model"><span>连接</span><select name="connectionId" aria-label="选择 AI 连接"><option value="">本地测试</option>' + connectionOptions + '</select></label></div><span class="composer-hint">Enter 发送 · Shift Enter 换行</span></div></form><div class="prompt-suggestions"><button class="prompt-card" data-action="fill-prompt" data-prompt="帮我整理一个清晰的计划"><span class="prompt-icon">✦</span><span><strong>整理一个计划</strong><small>把想法变成下一步</small></span></button><button class="prompt-card" data-action="fill-prompt" data-prompt="帮我分析这个问题"><span class="prompt-icon">◌</span><span><strong>分析一个问题</strong><small>从不同角度深入思考</small></span></button><button class="prompt-card" data-action="fill-prompt" data-prompt="帮我写一段文字"><span class="prompt-icon">Aa</span><span><strong>写一段文字</strong><small>从草稿开始表达</small></span></button><button class="prompt-card" data-action="fill-prompt" data-prompt="给我一些灵感"><span class="prompt-icon">⌁</span><span><strong>获得一些灵感</strong><small>打开新的可能性</small></span></button></div><p class="composer-note">Stella 可能会犯错，请核对重要信息。</p></div>';
    if (!selected) {
      return '<section class="page page--chat is-welcome" aria-label="聊天"><div class="welcome-shell"><div class="message-list"><div class="message-thread">' + welcome + '</div></div>' + composer + '</div></section>';
    }
    return '<section class="page page--chat" aria-label="聊天"><div class="chat-layout"><div class="chat-panel"><header class="chat-header"><div class="chat-title-wrap"><button class="icon-button chat-back" data-action="start-chat" aria-label="新建对话">＋</button><div><h2>' + esc(selected.title) + '</h2><p class="muted">' + esc(conversationModeLabel(selected)) + '</p></div></div><div class="chat-header-actions"><button class="icon-button" data-action="edit-conversation" data-conversation-id="' + esc(selected.id) + '" aria-label="编辑对话">⋯</button><button class="icon-button" data-action="delete-conversation" data-conversation-id="' + esc(selected.id) + '" aria-label="删除对话">×</button></div></header><div class="message-list" aria-live="polite"><div class="message-thread">' + (messages || '<div class="empty-state"><p>从这里开始聊天</p></div>') + '</div></div>' + composer + '</div></div></section>';
  }

  function groupMemberLabel(conversation) {
    var names = (conversation.memberPersonaIds || []).map(function (id) {
      var persona = findById(state.personas, id);
      return persona ? persona.name : '';
    }).filter(Boolean);
    return names.length ? names.join('、') : '顺序群聊';
  }

  function conversationModeLabel(conversation) {
    if (conversation && conversation.type === 'group') return groupMemberLabel(conversation);
    var connection = conversation && conversation.connectionId ? findById(state.connections, conversation.connectionId) : null;
    if (connection && normalizedProvider(connection) !== 'mock') {
      return providerLabel(connection) + (connection.model ? ' · ' + connection.model : '');
    }
    return '本地测试模式';
  }

  function renderMessage(message) {
    var role = message.role || 'assistant';
    var label = role === 'user' ? '你' : (message.authorName || (role === 'system' ? '系统' : 'Stella'));
    var source = message.provider && message.model
      ? '<small class="message__source">' + esc(message.provider) + ' · ' + esc(message.model) + '</small>'
      : '';
    var actions = message.status === 'streaming'
      ? '<button class="button button--ghost button--small" data-action="stop-stream" data-message-id="' + esc(message.id) + '">停止生成</button>'
      : (message.status === 'cancelled' || message.status === 'failed'
        ? '<button class="button button--ghost button--small" data-action="retry-message" data-message-id="' + esc(message.id) + '">重试</button>' : '');
    return '<article class="message message--' + esc(role) + ' ' + (message.status === 'streaming' ? 'is-streaming' : '') + '" data-message-id="' + esc(message.id) + '">' +
      '<div class="message__meta"><strong>' + esc(label) + '</strong>' + source + '<time>' + esc(formatTime(message.createdAt)) + '</time></div>' +
      '<div class="message__content">' + esc(message.content || '') + (message.status === 'streaming' ? '<span class="typing-cursor" aria-label="正在输入">▌</span>' : '') + '</div>' +
      (actions ? '<div class="message__actions">' + actions + '</div>' : '') +
    '</article>';
  }

  function formatTime(value) {
    if (!value) return '';
    try { return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch (ignore) { return ''; }
  }

  function renderSpaces() {
    var cards = state.spaces.map(function (space) {
      var count = (space.conversationIds || []).length;
      return '<article class="entity-card"><div class="entity-card__head"><div><h2>' + esc(space.name) + '</h2><p class="muted">' + esc(space.description || '没有描述') + '</p></div><span class="badge">' + count + ' 个对话</span></div><div class="entity-card__actions"><button class="button button--ghost" data-action="edit-space" data-space-id="' + esc(space.id) + '">编辑</button><button class="button button--danger" data-action="delete-space" data-space-id="' + esc(space.id) + '">删除</button></div></article>';
    }).join('');
    return '<section class="page page--spaces"><div class="page-heading"><div><h1>空间</h1><p class="muted">整理对话，形成可复用的工作空间。</p></div><button class="button button--primary" data-action="new-space">新建空间</button></div><div class="entity-grid">' + (cards || '<div class="empty-state"><p>还没有空间</p><button class="button button--primary" data-action="new-space">创建空间</button></div>') + '</div></section>';
  }

  function renderTasks() {
    var schedules = state.schedules.map(function (schedule) {
      var space = findById(state.spaces, schedule.spaceId);
      var typeLabel = { once: '一次性', daily: '每天', weekly: '每周' }[schedule.scheduleType] || '每天';
      return '<article class="entity-card task-card"><div class="entity-card__head"><div><h2>' + esc(schedule.name) + '</h2><p class="muted">' + esc(space ? space.name : '未关联空间') + ' · ' + typeLabel + '</p></div><span class="badge ' + (schedule.enabled ? 'badge--success' : '') + '">' + (schedule.enabled ? '运行中' : '已暂停') + '</span></div><div class="entity-card__actions"><button class="button button--primary" data-action="run-task" data-schedule-id="' + esc(schedule.id) + '">立即运行</button><button class="button button--ghost" data-action="toggle-schedule" data-schedule-id="' + esc(schedule.id) + '">' + (schedule.enabled ? '暂停' : '启用') + '</button><button class="button button--danger" data-action="delete-schedule" data-schedule-id="' + esc(schedule.id) + '">删除</button></div></article>';
    }).join('');
    var runs = state.runs.slice().reverse().slice(0, 12).map(function (run) {
      var schedule = findById(state.schedules, run.scheduleId);
      return '<li class="run-row"><span><strong>' + esc(schedule ? schedule.name : '手动运行') + '</strong><small>' + esc(formatDateTime(run.startedAt)) + '</small></span><span class="badge badge--' + esc(run.status) + '">' + esc(runStatusLabel(run.status)) + '</span></li>';
    }).join('');
    return '<section class="page page--tasks"><div class="page-heading"><div><h1>任务</h1><p class="muted">按顺序运行空间中的对话。</p></div><button class="button button--primary" data-action="new-schedule">新建任务</button></div><div class="task-grid"><div><div class="section-heading"><h2>计划任务</h2></div><div class="entity-stack">' + (schedules || '<div class="empty-state"><p>还没有计划任务</p><button class="button button--primary" data-action="new-schedule">创建任务</button></div>') + '</div></div><div class="run-history"><div class="section-heading"><h2>运行记录</h2></div><ul>' + (runs || '<li class="empty-copy">暂无运行记录</li>') + '</ul></div></div></section>';
  }

  function renderSettings() {
    var connections = state.connections.map(function (connection) {
      return '<li class="settings-row"><span><strong>' + esc(connection.name) + '</strong><small>' + esc(connection.provider || 'mock') + (connection.model ? ' · ' + esc(connection.model) : '') + '</small></span><button class="button button--danger button--small" data-action="delete-connection" data-connection-id="' + esc(connection.id) + '">删除</button></li>';
    }).join('');
    var personas = state.personas.map(function (persona) {
      return '<li class="settings-row"><span><strong>' + esc(persona.name) + '</strong><small>' + esc(persona.description || '没有描述') + '</small></span><button class="button button--danger button--small" data-action="delete-persona" data-persona-id="' + esc(persona.id) + '">删除</button></li>';
    }).join('');
    return '<section class="page page--settings"><div class="page-heading"><div><h1>设置</h1><p class="muted">连接、人格和本地数据。</p></div></div><div class="settings-grid"><section class="settings-card"><div class="section-heading"><div><h2>连接</h2><p class="muted">密钥仅保存在当前页面。</p></div><button class="button button--primary" data-action="new-connection">添加连接</button></div><ul class="settings-list">' + (connections || '<li class="empty-copy">暂无连接，先使用本地回复。</li>') + '</ul></section><section class="settings-card"><div class="section-heading"><div><h2>人格</h2><p class="muted">群聊中的参与者。</p></div><button class="button button--primary" data-action="new-persona">添加人格</button></div><ul class="settings-list">' + (personas || '<li class="empty-copy">暂无人格</li>') + '</ul></section><section class="settings-card settings-card--wide"><div class="section-heading"><div><h2>偏好与数据</h2><p class="muted">数据保存在当前浏览器。</p></div></div><form class="inline-form" data-form="settings"><label>主题<select name="theme"><option value="dark" ' + (state.settings.theme === 'dark' ? 'selected' : '') + '>深色</option><option value="light" ' + (state.settings.theme === 'light' ? 'selected' : '') + '>浅色</option></select></label><label class="checkbox-label"><input type="checkbox" name="enterToSend" ' + (state.settings.enterToSend ? 'checked' : '') + '> Enter 发送消息</label><button class="button button--primary" type="submit">保存偏好</button></form><div class="data-actions"><button class="button button--ghost" data-action="export-data">导出数据</button><button class="button button--danger" data-action="clear-data">清除本地数据</button></div></section></div></section>';
  }

  function formatDateTime(value) {
    if (!value) return '';
    try { return new Date(value).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch (ignore) { return ''; }
  }

  function runStatusLabel(status) {
    return { running: '运行中', completed: '完成', failed: '失败' }[status] || status;
  }

  function openModal(title, body, options) {
    if (typeof document === 'undefined') return;
    modal = getModal() || modal;
    if (!modal) return;
    var opts = options || {};
    // Always rebuild the dialog. Reusing the shell can leave the initial
    // placeholder title/body visible when the host markup was already hidden.
    modal.innerHTML = '<div class="modal-backdrop" data-action="close-modal"><section class="modal modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title" data-modal-panel><header class="modal__head modal-head"><div><div class="eyebrow">编辑</div><h2 id="modal-title">' + esc(title) + '</h2></div><button class="icon-button icon-btn" type="button" data-action="close-modal" aria-label="关闭">×</button></header><div class="modal__body" id="modal-body">' + body + '</div></section></div>';
    modal.hidden = false;
    modal.classList.add('is-open');
    var first = modal.querySelector('input, textarea, select');
    if (first && !opts.noFocus) setTimeout(function () { first.focus(); }, 0);
  }

  function closeModal() {
    if (typeof document === 'undefined') return;
    if (!modal) modal = getModal();
    if (modal) {
      modal.classList.remove('is-open');
      modal.hidden = true;
      modal.innerHTML = '';
    }
  }

  function formField(label, name, value, type, extra) {
    var control = type === 'textarea' ? '<textarea name="' + name + '" rows="3">' + esc(value || '') + '</textarea>' : '<input type="' + (type || 'text') + '" name="' + name + '" value="' + esc(value || '') + '" ' + (extra || '') + '>';
    return '<label class="form-field"><span>' + esc(label) + '</span>' + control + '</label>';
  }

  function openConversationForm(id) {
    var existing = id ? getConversation(id) : null;
    var selectedType = existing ? existing.type : 'private';
    var defaultConnection = !existing && state.connections.find(function (connection) { return isRemoteProvider(connection); }) || (!existing && state.connections[0]);
    var selectedConnectionId = existing ? existing.connectionId : (defaultConnection ? defaultConnection.id : '');
    var connectionOptions = '<option value="" ' + (!selectedConnectionId ? 'selected' : '') + '>模拟连接（演示）</option>' + state.connections.map(function (connection) { return '<option value="' + esc(connection.id) + '" ' + (selectedConnectionId === connection.id ? 'selected' : '') + '>' + esc(connection.name) + '</option>'; }).join('');
    var personaOptions = state.personas.map(function (persona) { return '<label class="checkbox-label"><input type="checkbox" name="memberPersonaIds" value="' + esc(persona.id) + '" ' + (existing && (existing.memberPersonaIds || []).indexOf(persona.id) >= 0 ? 'checked' : '') + '>' + esc(persona.name) + '</label>'; }).join('');
    openModal(existing ? '编辑对话' : '新建对话', '<form data-form="conversation" data-id="' + esc(id || '') + '">' + formField('标题', 'title', existing ? existing.title : '', 'text', 'required placeholder="例如：产品讨论"') + '<label>类型<select name="type"><option value="private" ' + (selectedType === 'private' ? 'selected' : '') + '>私聊</option><option value="group" ' + (selectedType === 'group' ? 'selected' : '') + '>群聊（顺序运行）</option></select></label><label>连接<select name="connectionId">' + connectionOptions + '</select></label><fieldset><legend>群聊人格</legend>' + (personaOptions || '<span class="muted">请先创建人格</span>') + '</fieldset><div class="modal__actions"><button class="button button--ghost" type="button" data-action="close-modal">取消</button><button class="button button--primary" type="submit">保存</button></div></form>');
  }

  function openSpaceForm(id) {
    var existing = id ? findById(state.spaces, id) : null;
    var conversations = state.conversations.map(function (conversation) { return '<label class="checkbox-label"><input type="checkbox" name="conversationIds" value="' + esc(conversation.id) + '" ' + (existing && (existing.conversationIds || []).indexOf(conversation.id) >= 0 ? 'checked' : '') + '>' + esc(conversation.title) + '</label>'; }).join('');
    openModal(existing ? '编辑空间' : '新建空间', '<form data-form="space" data-id="' + esc(id || '') + '">' + formField('名称', 'name', existing ? existing.name : '', 'text', 'required placeholder="例如：发布准备"') + formField('描述', 'description', existing ? existing.description : '', 'textarea', '') + '<fieldset><legend>包含的对话</legend>' + (conversations || '<span class="muted">请先创建对话</span>') + '</fieldset><div class="modal__actions"><button class="button button--ghost" type="button" data-action="close-modal">取消</button><button class="button button--primary" type="submit">保存</button></div></form>');
  }

  function openScheduleForm(id) {
    var existing = id ? findById(state.schedules, id) : null;
    var spaces = state.spaces.map(function (space) { return '<option value="' + esc(space.id) + '" ' + (existing && existing.spaceId === space.id ? 'selected' : '') + '>' + esc(space.name) + '</option>'; }).join('');
    var scheduleType = existing && existing.scheduleType ? existing.scheduleType : 'daily';
    openModal(existing ? '编辑任务' : '新建任务', '<form data-form="schedule" data-id="' + esc(id || '') + '">' + formField('名称', 'name', existing ? existing.name : '', 'text', 'required placeholder="例如：每日总结"') + '<label>空间<select name="spaceId" required>' + (spaces || '<option value="">请先创建空间</option>') + '</select></label><label>执行周期<select name="scheduleType"><option value="once" ' + (scheduleType === 'once' ? 'selected' : '') + '>一次性</option><option value="daily" ' + (scheduleType === 'daily' ? 'selected' : '') + '>每天</option><option value="weekly" ' + (scheduleType === 'weekly' ? 'selected' : '') + '>每周</option></select></label><label>提示词<textarea name="prompt" rows="3" placeholder="例如：整理今天的学习重点">' + esc(existing && existing.prompt || '') + '</textarea></label><label class="checkbox-label"><input type="checkbox" name="enabled" ' + (existing ? (existing.enabled ? 'checked' : '') : 'checked') + '> 启用计划</label><div class="modal__actions"><button class="button button--ghost" type="button" data-action="close-modal">取消</button><button class="button button--primary" type="submit">保存</button></div></form>');
  }

  function openConnectionForm(id) {
    var existing = id ? findById(state.connections, id) : null;
    var provider = normalizedProvider(existing || { provider: 'deepseek' }) || 'deepseek';
    var defaults = {
      deepseek: { name: 'DeepSeek', model: 'deepseek-chat', endpoint: 'https://api.deepseek.com' },
      openai: { name: 'OpenAI', model: 'gpt-4o-mini', endpoint: 'https://api.openai.com/v1' },
      openai_compatible: { name: '兼容接口', model: '', endpoint: '' },
      mock: { name: '演示连接', model: '', endpoint: '' }
    };
    var preset = defaults[provider] || defaults.deepseek;
    var currentName = existing ? existing.name : preset.name;
    var currentModel = existing ? existing.model : preset.model;
    var currentEndpoint = existing ? existing.endpoint : preset.endpoint;
    var providerOptions = [['deepseek', 'DeepSeek'], ['openai', 'OpenAI'], ['openai_compatible', 'OpenAI Compatible'], ['mock', '演示模式']].map(function (item) {
      return '<option value="' + item[0] + '" ' + (provider === item[0] ? 'selected' : '') + '>' + item[1] + '</option>';
    }).join('');
    openModal(existing ? '编辑连接' : '添加连接', '<form data-form="connection" data-id="' + esc(id || '') + '">' + formField('名称', 'name', currentName, 'text', 'required placeholder="例如：我的 DeepSeek"') + '<label class="form-field"><span>提供商</span><select name="provider">' + providerOptions + '</select></label>' + formField('模型', 'model', currentModel, 'text', 'placeholder="例如：deepseek-chat"') + formField('API 地址', 'endpoint', currentEndpoint, 'url', 'placeholder="DeepSeek 可填 https://api.deepseek.com"') + formField('密钥（仅内存）', 'secret', '', 'password', 'placeholder="关闭页面后不会保留" autocomplete="off"') + '<small class="muted">DeepSeek 地址会自动补全为 /chat/completions。浏览器刷新后需要重新输入密钥。</small><div class="modal__actions"><button class="button button--ghost" type="button" data-action="close-modal">取消</button><button class="button button--primary" type="submit">保存</button></div></form>');
  }

  function openPersonaForm(id) {
    var existing = id ? findById(state.personas, id) : null;
    openModal(existing ? '编辑人格' : '添加人格', '<form data-form="persona" data-id="' + esc(id || '') + '">' + formField('名称', 'name', existing ? existing.name : '', 'text', 'required placeholder="例如：研究员"') + formField('简介', 'description', existing ? existing.description : '', 'text', '') + formField('指令', 'instructions', existing ? existing.instructions : '', 'textarea', 'required placeholder="描述回答风格和职责"') + '<div class="modal__actions"><button class="button button--ghost" type="button" data-action="close-modal">取消</button><button class="button button--primary" type="submit">保存</button></div></form>');
  }

  function readForm(form) {
    var data = {};
    new FormData(form).forEach(function (value, key) {
      if (data[key] === undefined) data[key] = value;
      else if (Array.isArray(data[key])) data[key].push(value);
      else data[key] = [data[key], value];
    });
    // FormData omits unchecked checkboxes; normalize common values.
    form.querySelectorAll('input[type="checkbox"]').forEach(function (box) {
      if (box.name === 'enabled' || box.name === 'enterToSend') data[box.name] = box.checked;
    });
    return data;
  }

  function saveConversation(data, id) {
    var memberPersonaIds = data.memberPersonaIds || [];
    if (!Array.isArray(memberPersonaIds)) memberPersonaIds = [memberPersonaIds];
    var item = id ? getConversation(id) : null;
    if (!item) {
      item = { id: uid('conversation'), createdAt: now() };
      state.conversations.push(item);
    }
    Object.assign(item, { title: String(data.title || '未命名对话').trim(), type: data.type === 'group' ? 'group' : 'private', connectionId: data.connectionId || '', memberPersonaIds: memberPersonaIds, updatedAt: now() });
    state.settings.activeConversationId = item.id;
    persist();
    closeModal();
    render();
  }

  function saveSpace(data, id) {
    var conversationIds = data.conversationIds || [];
    if (!Array.isArray(conversationIds)) conversationIds = [conversationIds];
    var item = id ? findById(state.spaces, id) : null;
    if (!item) { item = { id: uid('space'), createdAt: now() }; state.spaces.push(item); }
    Object.assign(item, { name: String(data.name || '未命名空间').trim(), description: String(data.description || '').trim(), conversationIds: conversationIds, updatedAt: now() });
    persist(); closeModal(); render();
  }

  function saveSchedule(data, id) {
    var item = id ? findById(state.schedules, id) : null;
    if (!item) { item = { id: uid('schedule'), createdAt: now() }; state.schedules.push(item); }
    var scheduleType = ['once', 'daily', 'weekly'].indexOf(data.scheduleType) >= 0 ? data.scheduleType : 'daily';
    var intervalMinutes = scheduleType === 'once' ? 0 : (scheduleType === 'weekly' ? 10080 : 1440);
    Object.assign(item, { name: String(data.name || '未命名任务').trim(), spaceId: data.spaceId || '', scheduleType: scheduleType, prompt: String(data.prompt || '').trim(), intervalMinutes: intervalMinutes, enabled: data.enabled !== false, updatedAt: now(), nextRunAt: new Date(Date.now() + Math.max(1, intervalMinutes) * 60000).toISOString() });
    persist(); closeModal(); render();
  }

  function saveConnection(data, id) {
    var item = id ? findById(state.connections, id) : null;
    if (!item) { item = { id: uid('connection'), createdAt: now() }; state.connections.push(item); }
    var secret = String(data.secret || '');
    Object.assign(item, { name: String(data.name || '未命名连接').trim(), provider: String(data.provider || 'mock').trim(), model: String(data.model || '').trim(), endpoint: String(data.endpoint || '').trim(), apiKeyRef: item.apiKeyRef || uid('key-ref'), keyHint: secret ? '••••' + secret.slice(-4) : (item.keyHint || ''), updatedAt: now() });
    if (secret) keyVault[item.apiKeyRef] = secret;
    persist(); closeModal(); render();
  }

  function savePersona(data, id) {
    var item = id ? findById(state.personas, id) : null;
    if (!item) { item = { id: uid('persona'), createdAt: now() }; state.personas.push(item); }
    Object.assign(item, { name: String(data.name || '未命名人格').trim(), description: String(data.description || '').trim(), instructions: String(data.instructions || '').trim(), updatedAt: now() });
    persist(); closeModal(); render();
  }

  function addMessage(conversationId, role, content, extra) {
    var message = Object.assign({ id: uid('message'), conversationId: conversationId, role: role, content: content || '', status: 'complete', createdAt: now() }, extra || {});
    state.messages.push(message);
    var conversation = getConversation(conversationId);
    if (conversation) conversation.updatedAt = now();
    persist();
    return message;
  }

  function mockText(conversation, prompt, persona) {
    var clean = String(prompt || '').trim();
    if (conversation && conversation.type === 'group') return '我先根据“' + clean.slice(0, 80) + '”整理一个观点，接下来请其他成员补充。';
    return '这是一次模拟流式回复。我会围绕“' + clean.slice(0, 120) + '”继续思考，并把可执行的下一步列出来。';
  }

  function normalizedProvider(connection) {
    return String(connection && connection.provider || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  }

  function isRemoteProvider(connection) {
    var provider = normalizedProvider(connection);
    return provider === 'deepseek' || provider === 'openai' || provider === 'openai_compatible';
  }

  function remoteConnection(connection) {
    var provider = normalizedProvider(connection);
    return !!(connection && isRemoteProvider(connection) &&
      connection.apiKeyRef && keyVault[connection.apiKeyRef] && typeof global.fetch === 'function');
  }

  function providerLabel(connection) {
    var provider = normalizedProvider(connection);
    if (provider === 'deepseek') return 'DeepSeek';
    if (provider === 'openai') return 'OpenAI';
    if (provider === 'openai_compatible') return 'OpenAI Compatible';
    return 'StellaTalk';
  }

  function safeRemoteError(error, response) {
    var status = response && response.status;
    if (status === 401 || status === 403) return 'AI连接失败：密钥无效或没有权限。';
    if (status === 404) return 'AI连接失败：API 地址或模型不存在。';
    if (status === 429) return 'AI连接失败：请求过于频繁，请稍后重试。';
    if (status >= 500) return 'AI连接失败：服务暂时不可用，请稍后重试。';
    if (error && error.name === 'AbortError') return '已停止生成。';
    return 'AI连接失败，请检查网络、API 地址、模型和密钥。';
  }

  function responseText(payload) {
    if (!payload || typeof payload !== 'object') return '';
    if (typeof payload.content === 'string') return payload.content;
    if (payload.message && typeof payload.message.content === 'string') return payload.message.content;
    if (Array.isArray(payload.choices) && payload.choices[0]) {
      var choice = payload.choices[0];
      if (choice.message && typeof choice.message.content === 'string') return choice.message.content;
      if (typeof choice.text === 'string') return choice.text;
      if (choice.delta && typeof choice.delta.content === 'string') return choice.delta.content;
    }
    if (typeof payload.output_text === 'string') return payload.output_text;
    if (payload.output && Array.isArray(payload.output)) {
      return payload.output.map(function (item) {
        if (typeof item === 'string') return item;
        if (item && typeof item.text === 'string') return item.text;
        if (item && Array.isArray(item.content)) return item.content.map(function (part) { return part && (part.text || part.content) || ''; }).join('');
        return '';
      }).join('');
    }
    return '';
  }

  function conversationMessages(conversationId, persona) {
    var messages = getMessages(conversationId).filter(function (item) {
      if (item.role === 'user' || item.role === 'system') return true;
      return item.role === 'assistant' && item.status === 'complete' && String(item.content || '').trim();
    }).map(function (item) {
      return { role: item.role, content: String(item.content || '') };
    });
    if (persona && persona.instructions && !messages.some(function (item) { return item.role === 'system' && item.content === persona.instructions; })) {
      messages.unshift({ role: 'system', content: persona.instructions });
    }
    return messages;
  }

  function remoteReply(conversation, prompt, persona, message, connection) {
    var controller = typeof global.AbortController === 'function' ? new global.AbortController() : null;
    if (controller) streamControllers[message.id] = controller;
    var provider = normalizedProvider(connection);
    var body = {
      provider: provider,
      model: String(connection.model || '').trim(),
      endpoint: String(connection.endpoint || '').trim(),
      apiKey: keyVault[connection.apiKeyRef],
      messages: conversationMessages(conversation.id, persona),
      conversationId: conversation.id
    };
    var options = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    if (controller) options.signal = controller.signal;
    return global.fetch('/api/chat', options).then(function (response) {
      if (!response.ok) throw { response: response };
      return response.text().then(function (raw) {
        var payload;
        try { payload = raw ? JSON.parse(raw) : null; } catch (ignore) { throw { response: response }; }
        var text = responseText(payload);
        if (!text.trim()) throw { response: response };
        return text;
      });
    }).then(function (text) {
      if (message.status !== 'streaming') return message;
      message.content = text;
      message.status = 'complete';
      message.provider = providerLabel(connection);
      message.model = String(connection.model || '').trim() || '默认模型';
      message.updatedAt = now();
      persist();
      render();
      return message;
    }).catch(function (error) {
      if (message.status === 'cancelled') return message;
      message.status = 'failed';
      message.error = safeRemoteError(error, error && error.response);
      message.content = message.error;
      message.updatedAt = now();
      persist();
      render();
      notify(message.error, 'error');
      return message;
    }).then(function (result) {
      delete streamControllers[message.id];
      return result;
    });
  }

  function streamMockReply(conversation, prompt, persona, message) {
    var text = mockText(conversation, prompt, persona);
    var tokens = text.match(/.{1,5}/gu) || [text];
    var index = 0;
    return new Promise(function (resolve) {
      streamResolvers[message.id] = function () { resolve(message); };
      var timer = setInterval(function () {
        if (message.status !== 'streaming') {
          clearInterval(timer);
          delete streamTimers[message.id];
          delete streamResolvers[message.id];
          resolve(message);
          return;
        }
        message.content += tokens[index++] || '';
        if (index >= tokens.length) {
          clearInterval(timer);
          delete streamTimers[message.id];
          delete streamResolvers[message.id];
          message.status = 'complete';
          message.updatedAt = now();
          persist();
          render();
          resolve(message);
        } else {
          persist();
          render();
        }
      }, 45);
      streamTimers[message.id] = timer;
      render();
    });
  }

  function streamReply(conversationId, prompt, persona) {
    var conversation = getConversation(conversationId);
    if (!conversation) return Promise.resolve(null);
    var message = addMessage(conversationId, 'assistant', '', { status: 'streaming', authorName: persona ? persona.name : undefined });
    var connection = conversation.connectionId ? findById(state.connections, conversation.connectionId) : null;
    if (connection && isRemoteProvider(connection) && !remoteConnection(connection)) {
      message.status = 'failed';
      message.content = '请到“设置 → 连接”重新输入 API 密钥后再发送。密钥只保存在当前页面内存中。';
      message.error = 'missing_api_key';
      persist(); render(); notify('当前连接没有可用的 API 密钥', 'error');
      return Promise.resolve(message);
    }
    if (remoteConnection(connection)) return remoteReply(conversation, prompt, persona, message, connection);
    return streamMockReply(conversation, prompt, persona, message);
  }

  function stopStream(messageId) {
    var message = findById(state.messages, messageId);
    if (!message || message.status !== 'streaming') return false;
    if (streamTimers[messageId]) { clearInterval(streamTimers[messageId]); delete streamTimers[messageId]; }
    if (streamControllers[messageId]) { try { streamControllers[messageId].abort(); } catch (ignore) {} delete streamControllers[messageId]; }
    message.status = 'cancelled'; message.updatedAt = now();
    if (streamResolvers[messageId]) { var resolve = streamResolvers[messageId]; delete streamResolvers[messageId]; resolve(); }
    persist(); render(); notify('已停止生成', 'info'); return true;
  }

  function retryMessage(messageId) {
    var message = findById(state.messages, messageId);
    if (!message) return Promise.resolve(null);
    var messages = getMessages(message.conversationId);
    var index = messages.findIndex(function (item) { return item.id === messageId; });
    var previous = index > 0 ? messages[index - 1] : null;
    if (previous && previous.role === 'user') { message.status = 'cancelled'; persist(); return streamReply(message.conversationId, previous.content); }
    return Promise.resolve(null);
  }

  function sendMessage(conversationId, content) {
    var conversation = getConversation(conversationId);
    var text = String(content || '').trim();
    if (!conversation || !text) return Promise.resolve(null);
    addMessage(conversationId, 'user', text);
    render();
    if (conversation.type === 'group') return runGroupConversation(conversation, text);
    return streamReply(conversation.id, text);
  }

  function runGroupConversation(conversation, prompt, run) {
    var members = (conversation.memberPersonaIds || []).map(function (id) { return findById(state.personas, id); }).filter(Boolean);
    if (!members.length) members = [findById(state.personas, 'persona-stella') || { name: 'Stella' }];
    var chain = Promise.resolve([]);
    members.forEach(function (persona) {
      chain = chain.then(function (messages) {
        if (run) run.steps.push({ type: 'conversation', personaId: persona.id, status: 'running', startedAt: now() });
        return streamReply(conversation.id, prompt, persona).then(function (message) {
          if (run) { var step = run.steps[run.steps.length - 1]; if (step) { step.status = message && message.status === 'cancelled' ? 'cancelled' : 'completed'; step.finishedAt = now(); step.messageId = message && message.id; } persist(); }
          messages.push(message);
          return messages;
        });
      });
    });
    return chain;
  }

  function runSchedule(scheduleId) {
    var schedule = findById(state.schedules, scheduleId);
    if (!schedule) return Promise.resolve(null);
    var run = { id: uid('run'), scheduleId: schedule.id, status: 'running', startedAt: now(), finishedAt: null, steps: [] };
    state.runs.push(run); persist(); render();
    var space = findById(state.spaces, schedule.spaceId);
    var conversations = space ? (space.conversationIds || []).map(getConversation).filter(Boolean) : [];
    var chain = Promise.resolve();
    conversations.forEach(function (conversation) {
      chain = chain.then(function () {
        var step = { type: 'conversation', conversationId: conversation.id, status: 'running', startedAt: now() };
        run.steps.push(step); persist(); render();
        var prompt = schedule.prompt || ('请完成“' + (schedule.name || '计划任务') + '”的下一步工作。');
        if (conversation.type === 'group') return runGroupConversation(conversation, prompt, run).then(function () { step.status = 'completed'; step.finishedAt = now(); });
        return streamReply(conversation.id, prompt).then(function (message) { step.status = 'completed'; step.finishedAt = now(); step.messageId = message && message.id; });
      });
    });
    return chain.then(function () {
      run.status = 'completed'; run.finishedAt = now(); schedule.lastRunAt = run.finishedAt; if (schedule.scheduleType === 'once') schedule.enabled = false; persist(); render(); notify('任务已完成', 'success'); return run;
    }).catch(function (error) {
      run.status = 'failed'; run.error = String(error && error.message || error); run.finishedAt = now(); persist(); render(); notify('任务运行失败', 'error'); return run;
    });
  }

  function exportData(options) {
    var safe = clone(state);
    safe.connections = safe.connections.map(function (connection) { var copy = Object.assign({}, connection); delete copy.secret; delete copy.apiKey; delete copy.token; delete copy.password; return copy; });
    var json = JSON.stringify({ version: 1, exportedAt: now(), data: safe }, null, 2);
    var opts = options || {};
    if (opts.download !== false && typeof document !== 'undefined' && global.Blob && global.URL && global.URL.createObjectURL) {
      try {
        var blob = new Blob([json], { type: 'application/json' });
        var link = document.createElement('a');
        link.href = global.URL.createObjectURL(blob);
        link.download = 'stellatalk-export-' + new Date().toISOString().slice(0, 10) + '.json';
        link.click();
        setTimeout(function () { global.URL.revokeObjectURL(link.href); }, 0);
      } catch (ignore) { /* download is optional */ }
    }
    notify('数据已导出', 'success');
    return json;
  }

  function clearData() {
    Object.keys(streamTimers).forEach(function (id) { clearInterval(streamTimers[id]); delete streamTimers[id]; delete streamResolvers[id]; });
    Object.keys(streamResolvers).forEach(function (id) { delete streamResolvers[id]; });
    Object.keys(streamControllers).forEach(function (id) { try { streamControllers[id].abort(); } catch (ignore) {} delete streamControllers[id]; });
    state = blankState();
    Object.keys(keyVault).forEach(function (id) { delete keyVault[id]; });
    var storage = getStorage();
    if (storage) {
      try { storage.removeItem(STORAGE_KEY); } catch (ignore) { /* blocked storage */ }
    }
    render(); notify('本地数据已清除', 'success');
  }

  function deleteConversation(id) {
    state.conversations = state.conversations.filter(function (item) { return item.id !== id; });
    state.messages = state.messages.filter(function (item) { return item.conversationId !== id; });
    state.spaces.forEach(function (space) { space.conversationIds = (space.conversationIds || []).filter(function (conversationId) { return conversationId !== id; }); });
    if (state.settings.activeConversationId === id) delete state.settings.activeConversationId;
    persist(); render();
  }

  function onClick(event) {
    var view = event.target.closest && event.target.closest('[data-view]');
    if (view) { event.preventDefault(); setPage(view.dataset.view); return; }
    var actionNode = event.target.closest && event.target.closest('[data-action]');
    if (!actionNode) return;
    var action = actionNode.dataset.action;
    if (action === 'close-sidebar') {
      document.body.classList.remove('menu-open');
      var openSidebar = document.getElementById('sidebar');
      if (openSidebar) openSidebar.classList.remove('open');
      var menuButton = document.getElementById('mobile-menu-toggle');
      if (menuButton) menuButton.setAttribute('aria-expanded', 'false');
      return;
    }
    if (action === 'toggle-theme') {
      state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
      persist(); render(); return;
    }
    if (action === 'fill-prompt') {
      var promptBox = document.querySelector('[data-form="send-message"] textarea[name="content"]');
      if (promptBox) { promptBox.value = actionNode.dataset.prompt || ''; promptBox.focus(); }
      return;
    }
    if (action === 'choose-model') return setPage('settings');
    if (action === 'close-modal') {
      // The backdrop owns the close action; clicks inside the dialog should
      // keep it open, while the explicit X button always closes it.
      if (actionNode.classList.contains('modal-backdrop') && event.target.closest('[data-modal-panel], .modal-card, [role="dialog"]')) return;
      closeModal(); return;
    }
    if (action === 'new-conversation' || action === 'create-conversation' || action === 'new-chat' || action === 'start-chat') return openConversationForm();
    if (action === 'edit-conversation') return openConversationForm(actionNode.dataset.conversationId);
    if (action === 'select-conversation') { state.settings.activeConversationId = actionNode.dataset.conversationId; persist(); render(); return; }
    if (action === 'stop-stream') return stopStream(actionNode.dataset.messageId);
    if (action === 'retry-message') return retryMessage(actionNode.dataset.messageId);
    if (action === 'delete-conversation') { if (!global.confirm || global.confirm('删除这个对话及其消息？')) deleteConversation(actionNode.dataset.conversationId); return; }
    if (action === 'new-space' || action === 'create-space') return openSpaceForm();
    if (action === 'edit-space') return openSpaceForm(actionNode.dataset.spaceId);
    if (action === 'delete-space') { if (!global.confirm || global.confirm('删除这个空间？')) { state.spaces = state.spaces.filter(function (item) { return item.id !== actionNode.dataset.spaceId; }); state.schedules = state.schedules.filter(function (item) { return item.spaceId !== actionNode.dataset.spaceId; }); persist(); render(); } return; }
    if (action === 'new-schedule' || action === 'create-schedule' || action === 'new-task') return openScheduleForm();
    if (action === 'edit-schedule') return openScheduleForm(actionNode.dataset.scheduleId);
    if (action === 'run-task') return runSchedule(actionNode.dataset.scheduleId);
    if (action === 'toggle-schedule') { var schedule = findById(state.schedules, actionNode.dataset.scheduleId); if (schedule) { schedule.enabled = !schedule.enabled; persist(); render(); } return; }
    if (action === 'delete-schedule') { if (!global.confirm || global.confirm('删除这个任务及其计划？')) { state.schedules = state.schedules.filter(function (item) { return item.id !== actionNode.dataset.scheduleId; }); persist(); render(); } return; }
    if (action === 'new-connection') return openConnectionForm();
    if (action === 'edit-connection') return openConnectionForm(actionNode.dataset.connectionId);
    if (action === 'delete-connection') { if (!global.confirm || global.confirm('删除这个连接？')) { var connection = findById(state.connections, actionNode.dataset.connectionId); if (connection) delete keyVault[connection.apiKeyRef || connection.id]; state.connections = state.connections.filter(function (item) { return item.id !== actionNode.dataset.connectionId; }); persist(); render(); } return; }
    if (action === 'new-persona') return openPersonaForm();
    if (action === 'edit-persona') return openPersonaForm(actionNode.dataset.personaId);
    if (action === 'delete-persona') { if (!global.confirm || global.confirm('删除这个人格？')) { state.personas = state.personas.filter(function (item) { return item.id !== actionNode.dataset.personaId; }); state.conversations.forEach(function (conversation) { conversation.memberPersonaIds = (conversation.memberPersonaIds || []).filter(function (id) { return id !== actionNode.dataset.personaId; }); }); persist(); render(); } return; }
    if (action === 'export-data') return exportData();
    if (action === 'clear-data') { if (!global.confirm || global.confirm('清除所有本地数据？此操作不可撤销。')) clearData(); return; }
  }

  function onSubmit(event) {
    var form = event.target.closest && event.target.closest('form[data-form]');
    if (!form) return;
    event.preventDefault();
    var formType = form.dataset.form;
    var data = readForm(form);
    if (formType === 'send-message') {
      var textarea = form.querySelector('[name="content"]');
      if (textarea && textarea.value.trim()) {
        var content = textarea.value.trim();
        var conversationId = form.dataset.conversationId || '';
        var selectedConnection = data.connectionId || '';
        if (!conversationId) {
          var quick = { id: uid('conversation'), title: content.slice(0, 28) + (content.length > 28 ? '…' : ''), type: 'private', connectionId: selectedConnection, memberPersonaIds: [], createdAt: now(), updatedAt: now() };
          state.conversations.push(quick);
          state.settings.activeConversationId = quick.id;
          conversationId = quick.id;
          persist();
        } else if (selectedConnection) {
          var activeConversation = getConversation(conversationId);
          if (activeConversation) { activeConversation.connectionId = selectedConnection; persist(); }
        }
        textarea.value = '';
        sendMessage(conversationId, content);
      }
      return;
    }
    if (formType === 'conversation') return saveConversation(data, form.dataset.id || null);
    if (formType === 'space') return saveSpace(data, form.dataset.id || null);
    if (formType === 'schedule') return saveSchedule(data, form.dataset.id || null);
    if (formType === 'connection') return saveConnection(data, form.dataset.id || null);
    if (formType === 'persona') return savePersona(data, form.dataset.id || null);
    if (formType === 'settings') { state.settings.theme = data.theme === 'light' ? 'light' : 'dark'; state.settings.enterToSend = data.enterToSend !== false; persist(); render(); notify('偏好已保存', 'success'); }
  }

  function onKeyDown(event) {
    if (event.key !== 'Enter' || event.shiftKey || !state.settings.enterToSend) return;
    var target = event.target;
    if (!target || target.name !== 'content' || !target.closest('[data-form="send-message"]')) return;
    event.preventDefault();
    var form = target.closest('form');
    if (form) form.requestSubmit ? form.requestSubmit() : onSubmit({ target: form, preventDefault: function () {} });
  }

  function init() {
    if (initialized || typeof document === 'undefined') return api;
    initialized = true;
    if (!state) state = loadState();
    ensureScaffold();
    document.addEventListener('click', onClick);
    document.addEventListener('submit', onSubmit);
    document.addEventListener('keydown', onKeyDown);
    var menu = document.getElementById('mobile-menu-toggle');
    if (menu) menu.addEventListener('click', function () { var open = !document.body.classList.contains('menu-open'); document.body.classList.toggle('menu-open', open); var sidebar = document.getElementById('sidebar'); if (sidebar) sidebar.classList.toggle('open', open); menu.setAttribute('aria-expanded', open ? 'true' : 'false'); var backdrop = document.querySelector('.sidebar-backdrop'); if (backdrop) backdrop.hidden = !open; });
    var closeMenu = document.getElementById('sidebar-close');
    if (closeMenu) closeMenu.addEventListener('click', function () { document.body.classList.remove('menu-open'); var sidebar = document.getElementById('sidebar'); if (sidebar) sidebar.classList.remove('open'); var backdrop = document.querySelector('.sidebar-backdrop'); if (backdrop) backdrop.hidden = true; if (menu) menu.setAttribute('aria-expanded', 'false'); });
    var profile = document.getElementById('profile-button');
    if (profile) profile.addEventListener('click', function () { setPage('settings'); });
    var search = document.getElementById('conversation-search');
    if (search) search.addEventListener('input', renderSidebar);
    render();
    return api;
  }

  function getState() { return clone(state || loadState()); }

  var api = {
    init: init,
    render: render,
    setPage: setPage,
    getState: getState,
    sendMessage: sendMessage,
    streamReply: streamReply,
    runGroupConversation: runGroupConversation,
    runSchedule: runSchedule,
    stopStream: stopStream,
    retryMessage: retryMessage,
    addMessage: addMessage,
    exportData: exportData,
    clearData: clearData,
    openModal: openModal,
    closeModal: closeModal,
    keyVault: keyVault,
    storageKey: STORAGE_KEY
  };

  global.StellaTalk = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }
})(typeof window !== 'undefined' ? window : globalThis);
