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
  'drive:file_uploaded',
  'drive:file_updated',
  'activity:logged',
];

export function createRealtimeClient({
  onEvent,
  onStatusChange,
  onPollFallback,
  pollIntervalMs = 10_000,
}) {
  let source = null;
  let pollTimer = null;
  let currentStatus = 'disconnected';

  function setStatus(status) {
    currentStatus = status;
    onStatusChange?.(status);
    if (status === 'connected') {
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

  function connect() {
    disconnect();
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

  function disconnect() {
    stopPolling();
    if (source) {
      source.close();
      source = null;
    }
    currentStatus = 'disconnected';
    onStatusChange?.('disconnected');
  }

  return { connect, disconnect };
}
