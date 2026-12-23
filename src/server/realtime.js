const SUPABASE_REALTIME_TOPIC = 'ajanda:workspace';

function buildLightweightSignal(event, payload = {}) {
  return {
    event,
    projectId: payload?.projectId || payload?.project_id || null,
    ideaId: payload?.ideaId || payload?.idea?.id || null,
    taskId: payload?.taskId || payload?.task?.id || null,
    title: payload?.idea?.title || payload?.task?.title || payload?.file?.name || null,
    ts: Date.now(),
  };
}

export function createRealtimeHub(config = null, { fetchFn = fetch } = {}) {
  const clients = new Set();
  const canBroadcastSupabase = Boolean(
    config?.dbProvider === 'supabase' &&
      config?.supabase?.url &&
      config?.supabase?.secretKey
  );
  const supabaseBroadcastUrl = canBroadcastSupabase
    ? `${String(config.supabase.url).replace(/\/+$/, '')}/realtime/v1/api/broadcast`
    : '';
  const supabaseSecretKey = canBroadcastSupabase ? config.supabase.secretKey : '';

  const heartbeatTimer = setInterval(() => {
    for (const client of clients) {
      try {
        client.res.write(`: heartbeat ${Date.now()}\n\n`);
      } catch {
        clients.delete(client);
      }
    }
  }, 25_000);

  if (typeof heartbeatTimer.unref === 'function') {
    heartbeatTimer.unref();
  }

  function writeEvent(res, event, payload) {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  }

  function subscribe(req, res, { userId = null, projectId = null } = {}) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const client = { req, res, userId, projectId };
    clients.add(client);

    writeEvent(res, 'connected', {
      ok: true,
      clientsCount: clients.size,
      timestamp: new Date().toISOString(),
    });

    const cleanup = () => {
      clients.delete(client);
    };
    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);
  }

  function pushSupabaseBroadcast(event, payload) {
    if (!canBroadcastSupabase || event === 'connected') return;
    const signal = buildLightweightSignal(event, payload);
    fetchFn(supabaseBroadcastUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: supabaseSecretKey,
        Authorization: `Bearer ${supabaseSecretKey}`,
      },
      body: JSON.stringify({
        messages: [
          {
            topic: SUPABASE_REALTIME_TOPIC,
            event: 'workspace_event',
            payload: signal,
          },
        ],
      }),
      signal: AbortSignal.timeout(4000),
    }).catch(() => {
      // Non-fatal: clients have polling fallback if broadcast fails
    });
  }

  function broadcast(event, payload = {}) {
    for (const client of clients) {
      if (client.projectId && payload.projectId && client.projectId !== payload.projectId) {
        continue;
      }
      try {
        writeEvent(client.res, event, payload);
      } catch {
        clients.delete(client);
      }
    }
    pushSupabaseBroadcast(event, payload);
  }

  function closeAll() {
    clearInterval(heartbeatTimer);
    for (const client of clients) {
      try {
        client.res.end();
      } catch {
        // ignore close errors
      }
    }
    clients.clear();
  }

  return {
    subscribe,
    broadcast,
    closeAll,
    clientCount: () => clients.size,
    supabaseBroadcastEnabled: canBroadcastSupabase,
  };
}
