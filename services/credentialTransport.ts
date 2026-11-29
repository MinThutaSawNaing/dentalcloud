function sessionToken(): string | undefined {
  try {
    const session = JSON.parse(localStorage.getItem('dental_auth_session') || 'null');
    const token = session?.staffAuthToken || session?.patientAuthToken;
    return typeof token === 'string' && token ? token : undefined;
  } catch {
    return undefined;
  }
}

export function createCredentialFetch(baseUrl: string, anonKey: string, nativeFetch: typeof fetch): typeof fetch {
  const baseOrigin = new URL(baseUrl).origin;
  return async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const isDataApi = url.origin === baseOrigin && /^\/(rest\/v1|functions\/v1)\//.test(url.pathname);
    const token = request.headers.get('x-dental-session') || (isDataApi ? sessionToken() : undefined);
    if (token && isDataApi) request.headers.set('x-dental-session', token);

    const table = url.pathname.match(/^\/rest\/v1\/(users|doctors|patient_auth)$/)?.[1];
    if (table === 'doctors' && request.method === 'GET') {
      const select = url.searchParams.get('select');
      if (select?.startsWith('*')) {
        url.searchParams.set('select', 'id,location_id,name,email,phone,specialization,commission_percentage,commission_per_visit,commission_type,created_at' + select.slice(1));
        return nativeFetch(new Request(url, request));
      }
    }
    if (!table || !['POST', 'PATCH', 'DELETE'].includes(request.method)) return nativeFetch(request);
    return nativeFetch(`${baseUrl}/functions/v1/credential-auth`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json', apikey: anonKey, Authorization: `Bearer ${anonKey}`,
        ...(token ? { 'x-dental-session': token } : {})
      },
      body: JSON.stringify({ action: 'mutate', table, method: request.method,
        query: url.search, prefer: request.headers.get('prefer'),
        accept: request.headers.get('accept'), token,
        payload: request.method === 'DELETE' ? null : await request.json() }),
    });
  };
}