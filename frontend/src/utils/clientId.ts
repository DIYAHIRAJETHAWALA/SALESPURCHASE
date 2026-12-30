export function getClientId(): string {
  const key = 'sppro_client_id_v1';
  try {
    let id = localStorage.getItem(key) || '';
    if (!id) {
      id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(key, id);
    }
    return id;
  } catch {
    return 'session-anon';
  }
}

export function clientHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    'X-Client-Id': getClientId(),
    ...(extra || {}),
  };
}
