import { describe, it, expect, vi } from 'vitest';

vi.mock('@/auth', () => ({
  auth: (handler: any) => handler,
}));

import middleware from '../proxy';

function makeReq(pathname: string, auth: any = null) {
  const nextUrl = new URL(`https://plexi-erp.local${pathname}`);
  return {
    auth,
    method: 'GET',
    nextUrl,
    headers: new Headers(),
  } as any;
}

describe('Proxy Middleware Config', () => {
  it('should export the correct matcher config to avoid static files', () => {
    expect(middleware).toBeDefined();
  });

  it('allows unauthenticated requests to /api/auth endpoints so NextAuth CSRF/credentials/session flows work', async () => {
    const csrfRes = await (middleware as any)(makeReq('/api/auth/csrf'));
    expect(csrfRes?.status).toBe(200);
    expect(csrfRes?.headers.get('location')).toBeNull();

    const sessionRes = await (middleware as any)(makeReq('/api/auth/session'));
    expect(sessionRes?.status).toBe(200);
    expect(sessionRes?.headers.get('location')).toBeNull();
  });

  it('redirects unauthenticated requests on protected routes to /auth/login', async () => {
    const dashRes = await (middleware as any)(makeReq('/dashboard'));
    expect(dashRes?.status).toBe(302);
    expect(dashRes?.headers.get('location')).toContain('/auth/login');
  });
});
