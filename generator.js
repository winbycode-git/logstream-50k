(() => {
  const LEVELS = ['INFO', 'INFO', 'INFO', 'WARN', 'ERROR', 'DEBUG', 'DEBUG'];
  const SERVICES = ['api-gateway', 'auth-service', 'worker-node', 'db-replica', 'cache-redis', 'ingest-pipe'];
  const MESSAGES = [
    'Request completed in 14ms status=200 path=/v1/telemetry',
    'Cache miss for session key user_88421a; falling back to primary store',
    'High memory watermark detected on shard-04 (84.2% allocated)',
    'Connection timeout upstream=payment-core retry_attempt=2',
    'Batch flush committed 1,024 records to WAL segment 00094',
    'JWT signature verified for client_id=edge-proxy-eu',
    'Deadlock detected on table ledger_entries; transaction rolled back',
    'Heartbeat ACK received from replica-02 latency=3.1ms',
    'Rate limit threshold approaching for tenant=acme_corp (920/1000 rpm)',
    'TLS handshake completed cipher=TLS_AES_128_GCM_SHA256'
  ];

  let nextId = 1;

  function createLogEntry(timestampMs) {
    const d = new Date(timestampMs);
    const time = d.toTimeString().split(' ')[0] + '.' + String(d.getMilliseconds()).padStart(3, '0');
    const level = LEVELS[(Math.random() * LEVELS.length) | 0];
    const service = SERVICES[(Math.random() * SERVICES.length) | 0];
    const msg = MESSAGES[(Math.random() * MESSAGES.length) | 0];

    return {
      id: nextId++,
      time,
      level,
      service,
      message: `${msg} [req_${(Math.random() * 0xfffff | 0).toString(16)}]`
    };
  }

  window.LogGenerator = {
    generateInitialBatch(count = 50000) {
      const now = Date.now();
      const start = now - count * 40;
      const batch = new Array(count);
      for (let i = 0; i < count; i++) {
        batch[i] = createLogEntry(start + i * 40);
      }
      return batch;
    },

    startStream(onBatch, logsPerSecond = 25) {
      const intervalMs = 200;
      const batchSize = Math.max(1, Math.round((logsPerSecond * intervalMs) / 1000));
      const timer = setInterval(() => {
        const now = Date.now();
        const items = new Array(batchSize);
        for (let i = 0; i < batchSize; i++) {
          items[i] = createLogEntry(now);
        }
        onBatch(items);
      }, intervalMs);

      return () => clearInterval(timer);
    }
  };
})();
