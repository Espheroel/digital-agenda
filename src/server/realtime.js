export function createRealtimeHub() {
  const clients = new Set();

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
  };
}
