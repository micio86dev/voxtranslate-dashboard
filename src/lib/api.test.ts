import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as api from './api';

const BASE = 'http://localhost:3001';

/** Install a fetch mock returning a Response-like object. */
function mockFetch(
  opts: {
    ok?: boolean;
    status?: number;
    json?: unknown;
    jsonThrows?: boolean;
    blob?: Blob;
    rejects?: boolean;
  } = {},
) {
  const fn = vi.fn(async (_url: string, _init?: RequestInit) => {
    if (opts.rejects) throw new Error('network down');
    return {
      ok: opts.ok ?? true,
      status: opts.status ?? 200,
      json: async () => {
        if (opts.jsonThrows) throw new Error('bad json');
        return opts.json ?? {};
      },
      blob: async () => opts.blob ?? new Blob(['data']),
    };
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

function lastCall(fn: ReturnType<typeof vi.fn>) {
  const [url, init] = fn.mock.calls[fn.mock.calls.length - 1] as [string, RequestInit];
  return { url, init, body: init.body ? JSON.parse(init.body as string) : undefined };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('request() core behaviour', () => {
  it('returns ok + parsed data on success', async () => {
    mockFetch({ ok: true, status: 200, json: [{ id: 'o1' }] });
    const res = await api.listOrgs();
    expect(res).toEqual({ ok: true, status: 200, data: [{ id: 'o1' }] });
  });

  it('surfaces a non-ok status with the body', async () => {
    mockFetch({ ok: false, status: 402, json: { error: 'no credits' } });
    const res = await api.getCredits('o1');
    expect(res.ok).toBe(false);
    expect(res.status).toBe(402);
    expect(res.data).toEqual({ error: 'no credits' });
  });

  it('does not parse a 204 body', async () => {
    // A spy on json(), because that is the claim. The previous assertion here
    // (`fetch` was called once) only proved the request went out, and `jsonThrows`
    // cannot distinguish either — `request` swallows a throwing json() with
    // `.catch(() => null)`, which is the same `data: null` a 204 produces.
    const json = vi.fn(async () => ({ shouldNotBeRead: true }));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 204, json })),
    );
    const res = await api.deleteProject('o1', 'p1');
    expect(res).toEqual({ ok: true, status: 204, data: null });
    expect(json).not.toHaveBeenCalled();
  });

  it('yields null data when the body is not JSON', async () => {
    mockFetch({ ok: true, status: 200, jsonThrows: true });
    const res = await api.listOrgs();
    expect(res).toEqual({ ok: true, status: 200, data: null });
  });

  it('returns a status-0 failure when fetch throws', async () => {
    mockFetch({ rejects: true });
    const res = await api.listOrgs();
    expect(res).toEqual({ ok: false, status: 0, data: null });
  });

  it('omits Content-Type on a bodyless request, sets it with a body', async () => {
    const fn = mockFetch();
    await api.listOrgs();
    expect((lastCall(fn).init.headers as Record<string, string>)['Content-Type']).toBeUndefined();

    await api.createOrg({ name: 'Acme', slug: 'acme' });
    expect((lastCall(fn).init.headers as Record<string, string>)['Content-Type']).toBe(
      'application/json',
    );
  });

  it('attaches the bearer token when present', async () => {
    localStorage.setItem('voxb.token', 'jwt-xyz');
    const fn = mockFetch();
    await api.listOrgs();
    expect((lastCall(fn).init.headers as Record<string, string>).Authorization).toBe(
      'Bearer jwt-xyz',
    );
  });
});

// Every thin wrapper: assert method + URL (+ body where it carries one). This
// drives function + line coverage across the whole client surface.
type Row = {
  name: string;
  run: () => Promise<unknown>;
  method: string;
  path: string;
  body?: unknown;
};
const ROWS: Row[] = [
  {
    name: 'listOrgs',
    run: () => api.listOrgs(),
    method: 'GET',
    path: '/api/business/organizations',
  },
  {
    name: 'createOrg',
    run: () => api.createOrg({ name: 'Acme', slug: 'acme', plan: 'business' }),
    method: 'POST',
    path: '/api/business/organizations',
    body: { name: 'Acme', slug: 'acme', plan: 'business' },
  },
  {
    name: 'getOrg',
    run: () => api.getOrg('o1'),
    method: 'GET',
    path: '/api/business/organizations/o1',
  },
  {
    name: 'patchOrg',
    run: () => api.patchOrg('o1', { name: 'New' }),
    method: 'PATCH',
    path: '/api/business/organizations/o1',
    body: { name: 'New' },
  },
  {
    name: 'listMembers',
    run: () => api.listMembers('o1'),
    method: 'GET',
    path: '/api/business/organizations/o1/members',
  },
  {
    name: 'createInvite',
    run: () => api.createInvite('o1', { email: 'x@y.z', role: 'admin' }),
    method: 'POST',
    path: '/api/business/organizations/o1/invites',
    body: { email: 'x@y.z', role: 'admin' },
  },
  {
    name: 'getInvite',
    run: () => api.getInvite('tok en/+'),
    method: 'GET',
    path: `/api/business/invites/${encodeURIComponent('tok en/+')}`,
  },
  {
    name: 'acceptInvite',
    run: () => api.acceptInvite('t1'),
    method: 'POST',
    path: '/api/business/invites/t1/accept',
  },
  {
    name: 'removeMember',
    run: () => api.removeMember('o1', 'u1'),
    method: 'DELETE',
    path: '/api/business/organizations/o1/members/u1',
  },
  {
    name: 'changeMemberRole',
    run: () => api.changeMemberRole('o1', 'u1', 'admin'),
    method: 'PATCH',
    path: '/api/business/organizations/o1/members/u1',
    body: { role: 'admin' },
  },
  {
    name: 'listProjects',
    run: () => api.listProjects('o1'),
    method: 'GET',
    path: '/api/business/organizations/o1/projects',
  },
  {
    name: 'createProject',
    run: () => api.createProject('o1', { name: 'P', description: 'd', default_languages: ['en'] }),
    method: 'POST',
    path: '/api/business/organizations/o1/projects',
    body: { name: 'P', description: 'd', default_languages: ['en'] },
  },
  {
    name: 'getProject',
    run: () => api.getProject('o1', 'p1'),
    method: 'GET',
    path: '/api/business/organizations/o1/projects/p1',
  },
  {
    name: 'patchProject',
    run: () => api.patchProject('o1', 'p1', { name: 'Q' }),
    method: 'PATCH',
    path: '/api/business/organizations/o1/projects/p1',
    body: { name: 'Q' },
  },
  {
    name: 'deleteProject',
    run: () => api.deleteProject('o1', 'p1'),
    method: 'DELETE',
    path: '/api/business/organizations/o1/projects/p1',
  },
  {
    name: 'listVoiceMessages',
    run: () => api.listVoiceMessages('o1', 'p1'),
    method: 'GET',
    path: '/api/business/organizations/o1/projects/p1/voice-messages',
  },
  {
    name: 'voiceMessageAudioUrl',
    run: () => api.voiceMessageAudioUrl('o1', 'p1', 'vm1'),
    method: 'GET',
    path: '/api/business/organizations/o1/projects/p1/voice-messages/vm1/audio-url',
  },
  {
    name: 'getTranscript',
    run: () => api.getTranscript('s1'),
    method: 'GET',
    path: '/api/business/rooms/s1/transcript',
  },
  {
    name: 'translateTranscript',
    run: () => api.translateTranscript('s1', 'fr'),
    method: 'POST',
    path: '/api/business/rooms/s1/transcript/translate',
    body: { target_language: 'fr' },
  },
  {
    name: 'recordingUrl',
    run: () => api.recordingUrl('s1'),
    method: 'GET',
    path: '/api/business/rooms/s1/recording/url',
  },
  {
    name: 'getSessionReport',
    run: () => api.getSessionReport('s1'),
    method: 'GET',
    path: '/api/sessions/s1/report',
  },
  {
    name: 'getSessionSentiment',
    run: () => api.getSessionSentiment('s1'),
    method: 'GET',
    path: '/api/sessions/s1/sentiment',
  },
  {
    name: 'getCredits',
    run: () => api.getCredits('o1'),
    method: 'GET',
    path: '/api/business/organizations/o1/credits',
  },
  {
    name: 'purchaseCredits',
    run: () => api.purchaseCredits('o1', 500),
    method: 'POST',
    path: '/api/business/organizations/o1/credits/purchase',
    body: { credits_amount: 500 },
  },
  {
    name: 'subscribe',
    run: () => api.subscribe('o1', 'business', 'month'),
    method: 'POST',
    path: '/api/business/organizations/o1/subscription',
    body: { plan: 'business', interval: 'month' },
  },
  {
    name: 'getSubscription',
    run: () => api.getSubscription('o1'),
    method: 'GET',
    path: '/api/business/organizations/o1/subscription',
  },
  {
    name: 'billingPortal',
    run: () => api.billingPortal('o1'),
    method: 'POST',
    path: '/api/business/organizations/o1/subscription/portal',
  },
  {
    name: 'listTeams',
    run: () => api.listTeams('o1'),
    method: 'GET',
    path: '/api/business/organizations/o1/teams',
  },
  {
    name: 'createTeam',
    run: () => api.createTeam('o1', 'Eng'),
    method: 'POST',
    path: '/api/business/organizations/o1/teams',
    body: { name: 'Eng' },
  },
  {
    name: 'renameTeam',
    run: () => api.renameTeam('o1', 't1', 'Ops'),
    method: 'PATCH',
    path: '/api/business/organizations/o1/teams/t1',
    body: { name: 'Ops' },
  },
  {
    name: 'deleteTeam',
    run: () => api.deleteTeam('o1', 't1'),
    method: 'DELETE',
    path: '/api/business/organizations/o1/teams/t1',
  },
  {
    name: 'listTeamMembers',
    run: () => api.listTeamMembers('o1', 't1'),
    method: 'GET',
    path: '/api/business/organizations/o1/teams/t1/members',
  },
  {
    name: 'addTeamMember',
    run: () => api.addTeamMember('o1', 't1', 'u1'),
    method: 'POST',
    path: '/api/business/organizations/o1/teams/t1/members',
    body: { user_id: 'u1' },
  },
  {
    name: 'removeTeamMember',
    run: () => api.removeTeamMember('o1', 't1', 'u1'),
    method: 'DELETE',
    path: '/api/business/organizations/o1/teams/t1/members/u1',
  },
  {
    name: 'setTeamMemberRole',
    run: () => api.setTeamMemberRole('o1', 't1', 'u1', 'lead'),
    method: 'PATCH',
    path: '/api/business/organizations/o1/teams/t1/members/u1',
    body: { role: 'lead' },
  },
  {
    name: 'generateInsight',
    run: () => api.generateInsight('o1', { mode: 'qa', question: 'why?' }),
    method: 'POST',
    path: '/api/business/organizations/o1/insights',
    body: { mode: 'qa', question: 'why?' },
  },
  {
    name: 'createMeeting',
    run: () => api.createMeeting('o1', { title: 'T', scheduled_at: '2026-07-01T10:00:00Z' }),
    method: 'POST',
    path: '/api/business/organizations/o1/meetings',
    body: { title: 'T', scheduled_at: '2026-07-01T10:00:00Z' },
  },
  {
    name: 'getMeeting',
    run: () => api.getMeeting('o1', 'm1'),
    method: 'GET',
    path: '/api/business/organizations/o1/meetings/m1',
  },
  {
    name: 'updateMeeting',
    run: () => api.updateMeeting('o1', 'm1', { title: 'T2', scheduled_at: '2026-07-02T10:00:00Z' }),
    method: 'PATCH',
    path: '/api/business/organizations/o1/meetings/m1',
  },
  {
    name: 'cancelMeeting',
    run: () => api.cancelMeeting('o1', 'm1'),
    method: 'POST',
    path: '/api/business/organizations/o1/meetings/m1/cancel',
  },
  {
    name: 'getVapidKey',
    run: () => api.getVapidKey(),
    method: 'GET',
    path: '/api/push/vapid-public-key',
  },
  {
    name: 'subscribePush',
    run: () => api.subscribePush({ endpoint: 'e', keys: { p256dh: 'p', auth: 'a' } }),
    method: 'POST',
    path: '/api/push/subscribe',
    body: { endpoint: 'e', keys: { p256dh: 'p', auth: 'a' } },
  },
  {
    name: 'unsubscribePush',
    run: () => api.unsubscribePush('e'),
    method: 'DELETE',
    path: '/api/push/subscribe',
    body: { endpoint: 'e' },
  },
  {
    name: 'markNotificationRead',
    run: () => api.markNotificationRead('n1'),
    method: 'POST',
    path: '/api/notifications/n1/read',
  },
  {
    name: 'markAllNotificationsRead',
    run: () => api.markAllNotificationsRead(),
    method: 'POST',
    path: '/api/notifications/read-all',
  },
  {
    name: 'getNotifPreferences',
    run: () => api.getNotifPreferences(),
    method: 'GET',
    path: '/api/notifications/preferences',
  },
  {
    name: 'patchNotifPreferences',
    run: () => api.patchNotifPreferences({ timezone: 'UTC' }),
    method: 'PATCH',
    path: '/api/notifications/preferences',
    body: { timezone: 'UTC' },
  },
  {
    name: 'getStoryboard',
    run: () => api.getStoryboard('o1', 'p1'),
    method: 'GET',
    path: '/api/business/organizations/o1/projects/p1/storyboard',
  },
  {
    name: 'generateStoryboard',
    run: () => api.generateStoryboard('o1', 'p1', { lang: 'en' }),
    method: 'POST',
    path: '/api/business/organizations/o1/projects/p1/storyboard',
    body: { lang: 'en' },
  },
];

describe('endpoint wrappers', () => {
  for (const row of ROWS) {
    it(`${row.name} → ${row.method} ${row.path}`, async () => {
      const fn = mockFetch();
      await row.run();
      const c = lastCall(fn);
      expect(c.url).toBe(BASE + row.path);
      expect(c.init.method).toBe(row.method);
      if (row.body !== undefined) expect(c.body).toEqual(row.body);
    });
  }
});

describe('query-string builders', () => {
  it('listOrgRooms: bare vs fully-parameterised', async () => {
    const fn = mockFetch();
    await api.listOrgRooms('o1');
    expect(lastCall(fn).url).toBe(`${BASE}/api/business/organizations/o1/rooms`);

    await api.listOrgRooms('o1', {
      project_id: 'p1',
      page: 2,
      limit: 50,
      from: '2026-01-01',
      to: '2026-02-01',
      member_ids: 'u1,u2',
    });
    const url = lastCall(fn).url;
    expect(url).toContain('project_id=p1');
    expect(url).toContain('page=2');
    expect(url).toContain('limit=50');
    expect(url).toContain('from=2026-01-01');
    expect(url).toContain('to=2026-02-01');
    expect(url).toContain('member_ids=u1%2Cu2');
  });

  it('searchTranscripts: q only vs q+project+limit', async () => {
    const fn = mockFetch();
    await api.searchTranscripts('o1', { q: 'hello world' });
    expect(lastCall(fn).url).toContain('q=hello+world');

    await api.searchTranscripts('o1', { q: 'x', project_id: 'p1', limit: 5 });
    const url = lastCall(fn).url;
    expect(url).toContain('project_id=p1');
    expect(url).toContain('limit=5');
  });

  it("getTranscript: omits lang when unset, sends the reader's locale when given", async () => {
    // A call transcript is multilingual. `lang` is how the reader tells the server which
    // language to resolve every line into; without it the server falls back to the
    // language the reader used in that call, so the bare URL must stay clean.
    const fn = mockFetch();
    await api.getTranscript('s1');
    expect(lastCall(fn).url).toBe(`${BASE}/api/business/rooms/s1/transcript`);

    await api.getTranscript('s1', 'it');
    expect(lastCall(fn).url).toBe(`${BASE}/api/business/rooms/s1/transcript?lang=it`);
  });

  it('getTranscript: escapes a locale so it cannot forge query parameters', async () => {
    const fn = mockFetch();
    await api.getTranscript('s1', 'pt-BR&admin=1');
    expect(lastCall(fn).url).toContain('lang=pt-BR%26admin%3D1');
    expect(lastCall(fn).url).not.toContain('&admin=1');
  });

  it('listMeetings: bare vs from/to', async () => {
    const fn = mockFetch();
    await api.listMeetings('o1');
    expect(lastCall(fn).url).toBe(`${BASE}/api/business/organizations/o1/meetings`);
    await api.listMeetings('o1', { from: '2026-01-01', to: '2026-02-01' });
    expect(lastCall(fn).url).toContain('from=2026-01-01');
  });

  it('getAnalytics / getMemberAnalytics: default and explicit days', async () => {
    const fn = mockFetch();
    await api.getAnalytics('o1');
    expect(lastCall(fn).url).toContain('analytics?days=30');
    await api.getAnalytics('o1', 7);
    expect(lastCall(fn).url).toContain('days=7');
    await api.getMemberAnalytics('o1', 'u1');
    expect(lastCall(fn).url).toContain('/members/u1/analytics?days=30');
    await api.getMemberAnalytics('o1', 'u1', 90);
    expect(lastCall(fn).url).toContain('days=90');
  });

  it('listAudit: bare vs all filters', async () => {
    const fn = mockFetch();
    await api.listAudit('o1');
    expect(lastCall(fn).url).toBe(`${BASE}/api/business/organizations/o1/audit`);
    await api.listAudit('o1', {
      action: 'member.invited',
      from: '2026-01-01',
      to: '2026-02-01',
      q: 'ann',
      page: 3,
      limit: 25,
    });
    const url = lastCall(fn).url;
    expect(url).toContain('action=member.invited');
    expect(url).toContain('q=ann');
    expect(url).toContain('page=3');
  });

  it('listNotifications: bare vs unread+limit', async () => {
    const fn = mockFetch();
    await api.listNotifications();
    expect(lastCall(fn).url).toBe(`${BASE}/api/notifications`);
    await api.listNotifications({ unread: true, limit: 10 });
    const url = lastCall(fn).url;
    expect(url).toContain('unread=true');
    expect(url).toContain('limit=10');
  });
});

describe('uploadVoiceMessage', () => {
  const file = new File(['audio-bytes'], 'note.webm', { type: 'audio/webm' });

  it('POSTs multipart with the file + rounded duration, returns the created body', async () => {
    const fn = mockFetch({
      ok: true,
      status: 201,
      json: { id: 'vm1', translated: true, translate_blocked: null },
    });
    const res = await api.uploadVoiceMessage('o1', 'p1', file, 12.7);
    expect(res).toEqual({
      ok: true,
      status: 201,
      data: { id: 'vm1', translated: true, translate_blocked: null },
    });
    const init = fn.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(init.body).toBeInstanceOf(FormData);
    const form = init.body as FormData;
    expect(form.get('duration_seconds')).toBe('13');
    expect(form.get('file')).toBeInstanceOf(File);
    // no JSON Content-Type — the browser sets the multipart boundary
    expect((init.headers as Record<string, string>)['Content-Type']).toBeUndefined();
  });

  it('omits duration when null and handles a 204', async () => {
    const fn = mockFetch({ ok: true, status: 204 });
    const res = await api.uploadVoiceMessage('o1', 'p1', file, null);
    expect(res).toEqual({ ok: true, status: 204, data: null });
    const form = (fn.mock.calls[0][1] as RequestInit).body as FormData;
    expect(form.get('duration_seconds')).toBeNull();
  });

  it('returns a status-0 failure when fetch throws', async () => {
    mockFetch({ rejects: true });
    const res = await api.uploadVoiceMessage('o1', 'p1', file, 1);
    expect(res).toEqual({ ok: false, status: 0, data: null });
  });
});

describe('downloadTranscript', () => {
  beforeEach(() => {
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => 'blob:url'),
      revokeObjectURL: vi.fn(),
    });
  });

  it('fetches the export and triggers a download (txt)', async () => {
    const fn = mockFetch({ ok: true, blob: new Blob(['t']) });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const ok = await api.downloadTranscript('s1', 'txt');
    expect(ok).toBe(true);
    expect(lastCall(fn).url).toContain('/transcript/export?format=txt');
    expect(clickSpy).toHaveBeenCalled();
  });

  it('includes the language param for pdf', async () => {
    const fn = mockFetch({ ok: true });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await api.downloadTranscript('s1', 'pdf', 'fr');
    const url = lastCall(fn).url;
    expect(url).toContain('format=pdf');
    expect(url).toContain('language=fr');
  });

  it('returns false on a non-ok response', async () => {
    mockFetch({ ok: false, status: 404 });
    expect(await api.downloadTranscript('s1', 'txt')).toBe(false);
  });

  it('returns false when fetch throws', async () => {
    mockFetch({ rejects: true });
    expect(await api.downloadTranscript('s1', 'txt')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 2.1 [RED] — helpAssistantWsUrl / buildHelpAssistantWsUrl
// ---------------------------------------------------------------------------

describe('buildHelpAssistantWsUrl', () => {
  it('builds wss:// URL from https API base', () => {
    const url = api.buildHelpAssistantWsUrl('https://api.voxtranslate.app', 'org-123');
    expect(url).toBe(
      'wss://api.voxtranslate.app/api/business/organizations/org-123/help-assistant',
    );
  });

  it('builds ws:// URL from http API base', () => {
    const url = api.buildHelpAssistantWsUrl('http://localhost:3001', 'org-abc');
    expect(url).toBe('ws://localhost:3001/api/business/organizations/org-abc/help-assistant');
  });

  it('strips trailing slash from apiBase', () => {
    const url = api.buildHelpAssistantWsUrl('https://api.voxtranslate.app/', 'org-1');
    expect(url).toBe('wss://api.voxtranslate.app/api/business/organizations/org-1/help-assistant');
  });
});

describe('helpAssistantWsUrl', () => {
  it('returns a wss:// URL for the help-assistant endpoint', () => {
    const url = api.helpAssistantWsUrl('org-xyz');
    // Module-level API_BASE defaults to 'http://localhost:3001' in test env
    expect(url).toContain('/api/business/organizations/org-xyz/help-assistant');
    expect(url).toMatch(/^ws(s)?:\/\//);
  });
});

describe('current-org persistence', () => {
  it('round-trips through localStorage', () => {
    expect(api.currentOrgId()).toBeNull();
    api.setCurrentOrgId('o9');
    expect(api.currentOrgId()).toBe('o9');
  });

  it('swallows storage errors', () => {
    const getSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(api.currentOrgId()).toBeNull();
    expect(() => api.setCurrentOrgId('x')).not.toThrow();
    getSpy.mockRestore();
    setSpy.mockRestore();
  });
});

describe('phone catalogues and numbers (spec 0112)', () => {
  it('asks the org-scoped route for the organisation own numbers', async () => {
    const fn = mockFetch({ json: { numbers: [] } });
    const res = await api.listVoipNumbers('org-1');
    expect(lastCall(fn).url).toBe(`${BASE}/api/business/organizations/org-1/voip/numbers`);
    expect(res.ok).toBe(true);
    expect(res.data).toEqual({ numbers: [] });
  });

  it('reads the engine catalogue from the shared, unauthenticated route', async () => {
    // Shared with the call app on purpose: a tier list that drifts between the dialer
    // and the room is a tier list someone will have to reconcile by hand.
    const fn = mockFetch({ json: { engines: [{ id: 'standard' }] } });
    const res = await api.getEngines();
    expect(lastCall(fn).url).toBe(`${BASE}/api/engines`);
    expect(res.data?.engines).toHaveLength(1);
  });

  it('reads the language catalogue from the shared route', async () => {
    const fn = mockFetch({ json: { languages: [], regions: [] } });
    const res = await api.getLanguageCatalogue();
    expect(lastCall(fn).url).toBe(`${BASE}/api/languages`);
    expect(res.data?.regions).toEqual([]);
  });

  it('surfaces a failure rather than inventing an empty catalogue', async () => {
    // The dialer must be able to tell "no engines configured" from "the request failed";
    // a silent empty list would render a tier select with nothing in it and no reason.
    mockFetch({ rejects: true });
    const res = await api.getEngines();
    expect(res.ok).toBe(false);
    expect(res.data).toBeNull();
  });
});

describe('VoIP wrappers hit the paths they claim', () => {
  // The e2e cannot stand in for these. Its stub matches the glob
  // `**/api/business/organizations**`, so a wrong path — `/voip/quotes` for `/voip/quote`
  // — still matches, misses every `url.includes()` branch and falls through to the org
  // list. The typo would surface in production, not in CI.
  const ORG = 'org-1';
  const PREFIX = `${BASE}/api/business/organizations/${ORG}/voip`;

  it('quote', async () => {
    const fn = mockFetch();
    await api.quoteVoipCall(ORG, { destination: '+390212345678' });
    const { url, init } = lastCall(fn);
    expect(url).toBe(`${PREFIX}/quote`);
    expect(init.method).toBe('POST');
  });

  it('dial', async () => {
    const fn = mockFetch();
    await api.dialVoipCall(ORG, {
      destination: '+390212345678',
      source_language: 'it',
      target_language: 'zh',
    });
    const { url, init } = lastCall(fn);
    expect(url).toBe(`${PREFIX}/calls`);
    expect(init.method).toBe('POST');
  });

  it('history, with its filters in the query string', async () => {
    const fn = mockFetch({ json: { calls: [], page: 2, limit: 25 } });
    await api.getVoipCalls(ORG, { projectId: 'p-1', page: 2, limit: 25 });
    const { url, init } = lastCall(fn);
    expect(init.method).toBe('GET');
    expect(url).toContain(`${PREFIX}/calls?`);
    expect(url).toContain('project_id=p-1');
    expect(url).toContain('page=2');
    expect(url).toContain('limit=25');
  });

  it('history, with no filters and therefore no query string', async () => {
    const fn = mockFetch({ json: { calls: [], page: 1, limit: 8 } });
    await api.getVoipCalls(ORG);
    expect(lastCall(fn).url).toBe(`${PREFIX}/calls`);
  });

  it('one call', async () => {
    const fn = mockFetch();
    await api.getVoipCall(ORG, 'c-1');
    expect(lastCall(fn).url).toBe(`${PREFIX}/calls/c-1`);
  });

  it('hang up', async () => {
    const fn = mockFetch();
    await api.hangUpVoipCall(ORG, 'c-1');
    const { url, init } = lastCall(fn);
    expect(url).toBe(`${PREFIX}/calls/c-1/hangup`);
    expect(init.method).toBe('POST');
  });

  it('video invite', async () => {
    const fn = mockFetch();
    await api.createVoipVideoInvite(ORG, 'c-1');
    const { url, init } = lastCall(fn);
    expect(url).toBe(`${PREFIX}/calls/c-1/video-invite`);
    expect(init.method).toBe('POST');
  });

  it('recording (hotfix 0.16.1)', async () => {
    const fn = mockFetch();
    await api.getVoipCallRecording(ORG, 'c-1');
    const { url, init } = lastCall(fn);
    expect(url).toBe(`${PREFIX}/calls/c-1/recording`);
    expect(init.method).toBe('GET');
  });

  it('settings, read and write, on the same path with different verbs', async () => {
    const fn = mockFetch();
    await api.getVoipSettings(ORG);
    expect(lastCall(fn).url).toBe(`${PREFIX}/settings`);
    expect(lastCall(fn).init.method).toBe('GET');

    await api.saveVoipSettings(ORG, { enabled: true, require_project: true });
    const put = lastCall(fn);
    expect(put.url).toBe(`${PREFIX}/settings`);
    expect(put.init.method).toBe('PUT');
    expect(put.body).toEqual({ enabled: true, require_project: true });
  });
});

describe('contact wrappers hit the paths they claim (spec 0114)', () => {
  const ORG = 'org-1';
  const PREFIX = `${BASE}/api/business/organizations/${ORG}/voip/contacts`;

  it('list, with the filters people actually use', async () => {
    const fn = mockFetch({ json: { contacts: [], page: 1, limit: 50 } });
    await api.listVoipContacts(ORG, {
      q: 'zhang',
      projectId: 'p-1',
      tag: 'supplier',
      language: 'zh',
    });
    const { url } = lastCall(fn);
    expect(url).toContain(`${PREFIX}?`);
    expect(url).toContain('q=zhang');
    expect(url).toContain('project_id=p-1');
    expect(url).toContain('tag=supplier');
    expect(url).toContain('language=zh');
  });

  it('list, with nothing to filter and therefore no query string', async () => {
    const fn = mockFetch({ json: { contacts: [], page: 1, limit: 50 } });
    await api.listVoipContacts(ORG);
    expect(lastCall(fn).url).toBe(PREFIX);
  });

  it('create, read, update and delete one contact', async () => {
    const fn = mockFetch({ json: { id: 'k-1' } });

    await api.createVoipContact(ORG, { name: 'Wei' });
    expect(lastCall(fn).url).toBe(PREFIX);
    expect(lastCall(fn).init.method).toBe('POST');

    await api.getVoipContact(ORG, 'k-1');
    expect(lastCall(fn).url).toBe(`${PREFIX}/k-1`);
    expect(lastCall(fn).init.method).toBe('GET');

    await api.updateVoipContact(ORG, 'k-1', { name: 'Wei Zhang' });
    expect(lastCall(fn).url).toBe(`${PREFIX}/k-1`);
    expect(lastCall(fn).init.method).toBe('PATCH');
    expect(lastCall(fn).body).toEqual({ name: 'Wei Zhang' });

    await api.deleteVoipContact(ORG, 'k-1');
    expect(lastCall(fn).url).toBe(`${PREFIX}/k-1`);
    expect(lastCall(fn).init.method).toBe('DELETE');
  });

  it('escapes the number in a lookup, because a + in a query string is a space', async () => {
    const fn = mockFetch({ json: { id: 'k-1', name: 'Wei', company: null, language: 'zh' } });
    await api.lookupVoipContact(ORG, '+8613800138000');
    expect(lastCall(fn).url).toBe(`${PREFIX}/lookup?e164=%2B8613800138000`);
  });

  it('reports an unknown number as a plain miss, not an error to handle', async () => {
    // Not knowing somebody is normal: the call page uses exactly this to decide whether
    // to offer to save a number.
    mockFetch({ ok: false, status: 404, json: { error: 'not found' } });
    const res = await api.lookupVoipContact(ORG, '+8613800138000');
    expect(res.ok).toBe(false);
    expect(res.status).toBe(404);
  });
});

describe('number wrappers hit the paths they claim (spec 0115)', () => {
  const ORG = 'org-1';
  const PREFIX = `${BASE}/api/business/organizations/${ORG}/voip/numbers`;

  it('search, in the terms a person asked in', async () => {
    const fn = mockFetch({ json: { offers: [] } });
    await api.searchVoipNumbers(ORG, { country: 'IT', areaCode: '02', kind: 'local', limit: 5 });
    const { url } = lastCall(fn);
    expect(url).toContain(`${PREFIX}/search?`);
    expect(url).toContain('country=IT');
    expect(url).toContain('area_code=02');
    expect(url).toContain('kind=local');
    expect(url).toContain('limit=5');
  });

  it('search with only a country, and no empty parameters trailing it', async () => {
    const fn = mockFetch({ json: { offers: [] } });
    await api.searchVoipNumbers(ORG, { country: 'DE' });
    expect(lastCall(fn).url).toBe(`${PREFIX}/search?country=DE`);
  });

  it('buy, carrying the key the whole idempotency story rests on', async () => {
    const fn = mockFetch({ json: { id: 'n-1' } });
    await api.buyVoipNumber(ORG, {
      e164: '+390212340001',
      country: 'IT',
      purchase_key: 'key-1',
    });
    const { url, init, body } = lastCall(fn);
    expect(url).toBe(PREFIX);
    expect(init.method).toBe('POST');
    expect(body.purchase_key).toBe('key-1');
  });

  it('verify, check and release', async () => {
    const fn = mockFetch({ json: { verification_status: 'pending' } });

    await api.verifyVoipNumber(ORG, 'n-1');
    expect(lastCall(fn).url).toBe(`${PREFIX}/n-1/verify`);
    expect(lastCall(fn).init.method).toBe('POST');

    await api.checkVoipVerification(ORG, 'n-1');
    expect(lastCall(fn).url).toBe(`${PREFIX}/n-1/verify/check`);

    await api.releaseVoipNumber(ORG, 'n-1');
    expect(lastCall(fn).url).toBe(`${PREFIX}/n-1`);
    expect(lastCall(fn).init.method).toBe('DELETE');
  });
});

describe('routing and answer wrappers (spec 0116)', () => {
  const ORG = 'org-1';

  it('reads and writes a number routing', async () => {
    const fn = mockFetch({ json: { ring_mode: 'owners' } });
    const prefix = `${BASE}/api/business/organizations/${ORG}/voip/numbers/n-1/routing`;

    await api.getVoipRouting(ORG, 'n-1');
    expect(lastCall(fn).url).toBe(prefix);
    expect(lastCall(fn).init.method).toBe('GET');

    await api.saveVoipRouting(ORG, 'n-1', {
      ring_mode: 'team',
      ring_user_ids: [],
      ring_team_id: 't-1',
      ring_seconds: 30,
      no_answer_action: 'refuse',
      forward_to: null,
      stranger_language: 'es',
    });
    expect(lastCall(fn).url).toBe(prefix);
    expect(lastCall(fn).init.method).toBe('PUT');
    expect(lastCall(fn).body).toMatchObject({ ring_mode: 'team', ring_team_id: 't-1' });
  });

  it('claims a ringing call', async () => {
    const fn = mockFetch({ json: { room: 'ph-abc' } });
    const res = await api.answerVoipCall(ORG, 'c-1', 'es');
    expect(lastCall(fn).url).toBe(
      `${BASE}/api/business/organizations/${ORG}/voip/calls/c-1/answer`,
    );
    expect(lastCall(fn).init.method).toBe('POST');
    expect(res.data?.room).toBe('ph-abc');
  });
});

describe('telephony analytics wrapper (spec 0117)', () => {
  it('asks for a window, admin-gated on the server', async () => {
    const fn = mockFetch({ json: { days: 30, totals: { calls: 0 } } });
    await api.getVoipAnalytics('org-1', 7);
    expect(lastCall(fn).url).toBe(`${BASE}/api/business/organizations/org-1/voip/analytics?days=7`);
  });

  it('defaults to thirty days, the same window the meetings view uses', async () => {
    const fn = mockFetch({ json: { days: 30, totals: { calls: 0 } } });
    await api.getVoipAnalytics('org-1');
    expect(lastCall(fn).url).toContain('days=30');
  });
});

describe('office hours wrappers (spec 0118)', () => {
  const ORG = 'org-1';
  const PREFIX = `${BASE}/api/business/organizations/${ORG}/voip/numbers/n-1/hours`;

  it('reads, writes and clears', async () => {
    const fn = mockFetch({ json: { configured: false } });

    await api.getVoipHours(ORG, 'n-1');
    expect(lastCall(fn).url).toBe(PREFIX);
    expect(lastCall(fn).init.method).toBe('GET');

    await api.saveVoipHours(ORG, 'n-1', {
      timezone: 'Europe/Rome',
      opens_at: [540, -1, -1, -1, -1, -1, -1],
      closes_at: [1020, -1, -1, -1, -1, -1, -1],
      closed_action: 'voicemail',
    });
    expect(lastCall(fn).init.method).toBe('PUT');
    expect(lastCall(fn).body).toMatchObject({ timezone: 'Europe/Rome' });

    // Clearing, rather than storing an empty week — "always open" is the absence of a
    // row, and the two must not be confusable.
    await api.clearVoipHours(ORG, 'n-1');
    expect(lastCall(fn).init.method).toBe('DELETE');
  });
});

// --- Regulatory requirements (spec 0119, dashboard) --------------------------

describe('voip number requirements wrappers (spec 0119)', () => {
  const ORG = 'org-1';
  const NUMBER = 'num-1';
  const PREFIX = `${BASE}/api/business/organizations/${ORG}/voip/numbers/${NUMBER}/requirements`;

  it('GETs the discovery/submission view', async () => {
    const fn = mockFetch({
      json: {
        status: 'pending_regulatory',
        status_reason: null,
        group: { status: 'pending', reused: false },
        requirements: [],
      },
    });
    const res = await api.getNumberRequirements(ORG, NUMBER);
    expect(lastCall(fn).url).toBe(PREFIX);
    expect(lastCall(fn).init.method).toBe('GET');
    expect(res.data?.status).toBe('pending_regulatory');
  });

  it('PUTs the submitted values, textual and address alike, and returns the fresh view', async () => {
    const fn = mockFetch({
      json: {
        status: 'pending_regulatory',
        status_reason: null,
        group: { status: 'pending', reused: false },
        requirements: [],
      },
    });
    await api.putNumberRequirements(ORG, NUMBER, [
      { requirement_id: 'r1', value: 'Acme Inc' },
      {
        requirement_id: 'r2',
        value: {
          first_name: 'A',
          last_name: 'B',
          business_name: 'Acme',
          street_address: '1 Main St',
          locality: 'Rome',
          postal_code: '00100',
          country_code: 'IT',
        },
      },
    ]);
    expect(lastCall(fn).init.method).toBe('PUT');
    expect(lastCall(fn).body).toEqual({
      values: [
        { requirement_id: 'r1', value: 'Acme Inc' },
        {
          requirement_id: 'r2',
          value: {
            first_name: 'A',
            last_name: 'B',
            business_name: 'Acme',
            street_address: '1 Main St',
            locality: 'Rome',
            postal_code: '00100',
            country_code: 'IT',
          },
        },
      ],
    });
  });

  it('POSTs /submit with no body and reports 202 regulatory_review', async () => {
    const fn = mockFetch({ ok: true, status: 202, json: { status: 'regulatory_review' } });
    const res = await api.submitNumberRequirements(ORG, NUMBER);
    expect(lastCall(fn).url).toBe(`${PREFIX}/submit`);
    expect(lastCall(fn).init.method).toBe('POST');
    expect(res.status).toBe(202);
    expect(res.data).toEqual({ status: 'regulatory_review' });
  });

  it('surfaces submission_already_pending as a 409', async () => {
    const fn = mockFetch({ ok: false, status: 409, json: { error: 'submission_already_pending' } });
    const res = await api.submitNumberRequirements(ORG, NUMBER);
    expect(lastCall(fn).url).toBe(`${PREFIX}/submit`);
    expect(res.ok).toBe(false);
    expect(res.data).toEqual({ error: 'submission_already_pending' });
  });

  it('POSTs /refresh and returns the current status', async () => {
    const fn = mockFetch({ json: { status: 'active', status_reason: null } });
    const res = await api.refreshNumberRequirements(ORG, NUMBER);
    expect(lastCall(fn).url).toBe(`${PREFIX}/refresh`);
    expect(lastCall(fn).init.method).toBe('POST');
    expect(res.data).toEqual({ status: 'active', status_reason: null });
  });

  it('surfaces refresh_too_soon as a 429, the 1/30s throttle', async () => {
    const fn = mockFetch({ ok: false, status: 429, json: { error: 'refresh_too_soon' } });
    const res = await api.refreshNumberRequirements(ORG, NUMBER);
    expect(lastCall(fn).url).toBe(`${PREFIX}/refresh`);
    expect(res.status).toBe(429);
  });
});

describe('uploadRequirementDocument', () => {
  const ORG = 'org-1';
  const NUMBER = 'num-1';
  const file = new File(['%PDF-'], 'proof.pdf', { type: 'application/pdf' });

  it('POSTs multipart with requirement_id BEFORE file, per the server field-order contract', async () => {
    const fn = mockFetch({
      ok: true,
      status: 201,
      json: { requirement_id: 'r1', document: { av_scan_status: 'pending' } },
    });
    const res = await api.uploadRequirementDocument(ORG, NUMBER, 'r1', file);
    const [url, init] = fn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      `${BASE}/api/business/organizations/${ORG}/voip/numbers/${NUMBER}/requirements/documents`,
    );
    expect(init.method).toBe('POST');
    expect(init.body).toBeInstanceOf(FormData);
    const form = init.body as FormData;
    expect([...form.keys()]).toEqual(['requirement_id', 'file']);
    expect(form.get('requirement_id')).toBe('r1');
    expect(form.get('file')).toBeInstanceOf(File);
    expect((init.headers as Record<string, string>)['Content-Type']).toBeUndefined();
    expect(res).toEqual({
      ok: true,
      status: 201,
      data: { requirement_id: 'r1', document: { av_scan_status: 'pending' } },
    });
  });

  it('surfaces a server refusal (e.g. document_type_unsupported, 415) without throwing', async () => {
    mockFetch({ ok: false, status: 415, json: { error: 'document_type_unsupported' } });
    const res = await api.uploadRequirementDocument(ORG, NUMBER, 'r1', file);
    expect(res).toEqual({ ok: false, status: 415, data: { error: 'document_type_unsupported' } });
  });

  it('returns a status-0 failure when fetch throws (network/transport failure)', async () => {
    mockFetch({ rejects: true });
    const res = await api.uploadRequirementDocument(ORG, NUMBER, 'r1', file);
    expect(res).toEqual({ ok: false, status: 0, data: null });
  });
});
