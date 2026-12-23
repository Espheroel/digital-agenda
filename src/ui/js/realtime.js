const TRACKED_EVENTS = [
  'connected',
  'project:created',
  'project:updated',
  'project:deleted',
  'idea:created',
  'idea:updated',
  'idea:deleted',
  'idea:commented',
  'task:created',
  'task:updated',
  'task:deleted',
  'note:created',
  'note:updated',
  'note:deleted',
  'drive:file_uploaded',
  'drive:file_updated',
  'activity:logged',
];

const SUPABASE_TOPIC = 'realtime:ajanda:workspace';

export function createRealtimeClient({
  onEvent,
  onStatusChange,
  onPollFallback,
  pollIntervalMs = 10_000,
}) {
  let source = null;
  let ws = null;
  let wsHeartbeat = null;
  let wsReconnectTimer = null;
  let pollTimer = null;
  let refCounter = 1;
  let currentStatus = 'disconnected';
  let activeConfig = null;
  let closedByUser = false;
  let reconnectAttempts = 0;

  function setStatus(status) {
    if (status === currentStatus) return;
    currentStatus = status;
    onStatusChange?.(status);
    if (status === 'connected') {
      reconnectAttempts = 0;
      stopPolling();
    } else if (status === 'reconnecting') {
      startPolling();
    }
  }

  function startPolling() {
    if (pollTimer || typeof onPollFallback !== 'function') return;
    pollTimer = setInterval(() => {
      if (currentStatus !== 'connected') {
        onPollFallback();
      }
    }, pollIntervalMs);
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function cleanupWs() {
    if (wsHeartbeat) {
      clearInterval(wsHeartbeat);
      wsHeartbeat = null;
    }
    if (wsReconnectTimer) {
      clearTimeout(wsReconnectTimer);
      wsReconnectTimer = null;
    }
    if (ws) {
      try {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        ws.close();
      } catch {
        // ignore
      }
      ws = null;
    }
  }

  function connectSupabaseWebSocket(publicConfig) {
    const cleanUrl = String(publicConfig.supabaseUrl || '').replace(/\/+$/, '');
    const wsBase = cleanUrl.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
    const wsUrl = `${wsBase}/realtime/v1/websocket?apikey=${encodeURIComponent(
      publicConfig.supabasePublishableKey
    )}&vsn=1.0.0`;

    cleanupWs();
    setStatus('connecting');

    try {
      ws = new WebSocket(wsUrl);
    } catch {
      setStatus('reconnecting');
      return;
    }

    ws.onopen = () => {
      const joinRef = String(refCounter++);
      ws.send(
        JSON.stringify({
          topic: SUPABASE_TOPIC,
          event: 'phx_join',
          payload: {
            config: {
              broadcast: { self: false, ack: false },
              presence: { key: '' },
            },
          },
          ref: joinRef,
        })
      );

      wsHeartbeat = setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              topic: 'phoenix',
              event: 'heartbeat',
              payload: {},
              ref: String(refCounter++),
            })
          );
        }
      }, 25_000);
    };

    ws.onmessage = (evt) => {
      let msg;
      try {
        msg = JSON.parse(evt.data);
      } catch {
        return;
      }

      if (msg.event === 'phx_reply' && msg.topic === SUPABASE_TOPIC) {
        if (msg.payload?.status === 'ok') {
          setStatus('connected');
        } else {
          setStatus('reconnecting');
        }
        return;
      }

      if (msg.event === 'broadcast' && msg.payload?.event === 'workspace_event') {
        const signal = msg.payload?.payload || {};
        if (signal.event) {
          onEvent?.(signal.event, {
            projectId: signal.projectId || null,
            ideaId: signal.ideaId || null,
            taskId: signal.taskId || null,
            idea: signal.title ? { id: signal.ideaId, title: signal.title } : undefined,
            task: signal.title ? { id: signal.taskId, title: signal.title } : undefined,
          });
        }
      }
    };

    ws.onerror = () => {
      setStatus('reconnecting');
    };

    ws.onclose = () => {
      if (wsHeartbeat) {
        clearInterval(wsHeartbeat);
        wsHeartbeat = null;
      }
      if (!closedByUser) {
        setStatus('reconnecting');
        const delayMs = Math.min(30_000, 5000 * Math.pow(2, reconnectAttempts));
        reconnectAttempts = Math.min(reconnectAttempts + 1, 4);
        wsReconnectTimer = setTimeout(() => {
          if (!closedByUser && activeConfig) {
            connectSupabaseWebSocket(activeConfig);
          }
        }, delayMs);
      }
    };
  }

  function connectSse() {
    setStatus('connecting');
    source = new EventSource('/api/events/stream');

    source.onopen = () => {
      setStatus('connected');
    };

    source.onerror = () => {
      setStatus('reconnecting');
    };

    for (const eventName of TRACKED_EVENTS) {
      source.addEventListener(eventName, (evt) => {
        let payload = {};
        try {
          payload = JSON.parse(evt.data || '{}');
        } catch {
          payload = {};
        }
        onEvent?.(eventName, payload);
      });
    }
  }

  function connect(publicConfig = null) {
    disconnect();
    closedByUser = false;
    activeConfig = publicConfig;

    const useSupabaseWs = Boolean(
      publicConfig?.dbProvider === 'supabase' &&
        publicConfig?.supabaseUrl &&
        publicConfig?.supabasePublishableKey &&
        typeof WebSocket !== 'undefined'
    );

    if (useSupabaseWs) {
      connectSupabaseWebSocket(publicConfig);
    } else {
      connectSse();
    }
  }

  function disconnect() {
    closedByUser = true;
    stopPolling();
    cleanupWs();
    if (source) {
      source.close();
      source = null;
    }
    currentStatus = 'disconnected';
    onStatusChange?.('disconnected');
  }

  return { connect, disconnect };
}
