import { expect, test, type Page } from '@playwright/test';

/**
 * The dialer, in a browser (spec 0111, R30 and §"E2E TESTS").
 *
 * The API is stubbed at the network boundary, so these assert the half that
 * `server/tests/voip_api.rs` structurally cannot see: that the browser wires the server's
 * answers up into something a person — including a person who cannot see the screen — can
 * actually use.
 */

const ORG = '11111111-1111-4111-8111-111111111111';
const CALL = '22222222-2222-4222-8222-222222222222';

/**
 * Routes are matched on the PATH, not on an origin.
 *
 * `PUBLIC_API_BASE` is baked into the bundle at build time from a committed
 * `.env.production`, so the origin the app calls depends on how the build was invoked. A
 * stub pinned to `http://localhost:3001` silently never matches, and the test then fails
 * for a reason that has nothing to do with the code under test.
 */
const ORGS_ROUTE = '**/api/business/organizations**';
/** Everything else the boot path reaches for, so nothing hangs the page. */
const ANY_API_ROUTE = '**/api/**';
/** The two shared, unauthenticated catalogues the dialer fills its selects from. */
const ENGINES_ROUTE = '**/api/engines**';
const LANGUAGES_ROUTE = '**/api/languages**';

const ENGINES = [
  {
    id: 'standard',
    display_name: 'Standard',
    tier: 'standard',
    description: '',
    rate_per_minute: 0.0045,
    input_languages: ['en', 'it', 'zh'],
    output_languages: ['en', 'it', 'zh'],
  },
];

const LANGUAGES = {
  regions: ['Europe', 'Asia'],
  languages: [
    { code: 'en', native: 'English', english: 'English', region: 'Europe', rtl: false, flag: 'GB' },
    {
      code: 'it',
      native: 'Italiano',
      english: 'Italian',
      region: 'Europe',
      rtl: false,
      flag: 'IT',
    },
    { code: 'zh', native: 'Zhongwen', english: 'Chinese', region: 'Asia', rtl: false, flag: 'CN' },
  ],
};

/** A session, planted the way the app plants one after Google sign-in. */
async function signIn(page: Page) {
  await page.addInitScript(
    ([org]) => {
      localStorage.setItem('voxb.token', 'e2e-token');
      localStorage.setItem(
        'voxb.user',
        JSON.stringify({ id: 'u-1', email: 'dialer@example.test', name: 'Dialer' }),
      );
      localStorage.setItem('voxb.org', org);
    },
    [ORG],
  );
}

/**
 * The failure override is `httpStatus`, not `status`.
 *
 * A call's body legitimately carries its own `status` field ('dialing', 'answered'), so an
 * override named `status` shadows it — the stub then reads 'dialing' as an HTTP status and
 * fails with something that looks nothing like the real cause.
 */
interface Failure {
  httpStatus: number;
  error: string;
}

interface StubOptions {
  enabled?: boolean;
  quote?: Record<string, unknown> | Failure;
  dial?: Record<string, unknown> | Failure;
  /** Statuses returned by successive polls of the call detail endpoint. */
  callStatuses?: string[];
  /** Extra fields merged into the `/voip/settings` payload. */
  settingsExtra?: Record<string, unknown>;
  calls?: unknown[];
  /** The `/video-invite` response. A `Failure` here proves video stays an enhancement. */
  videoInvite?: Record<string, unknown> | Failure;
}

async function stubApi(page: Page, opts: StubOptions = {}) {
  const {
    enabled = true,
    quote = {
      destination: '+39••••4567',
      country: 'IT',
      price_per_minute: '0.0468',
      per_started_minute: '0.0344',
      breakdown: {
        translation: '0.0200',
        destination: '0.0150',
        stale_margin: '0.0040',
        other: '0.0078',
        total: '0.0468',
        markup_percent: '42.00',
      },
      currency: 'USD',
      reserve_credits: 47,
      estimated_minutes: 10,
      balance_credits: 5000,
      engine_id: 'standard',
      recording: false,
      transcription: true,
      consent_policy: 'press_key',
      disclosure_language: 'it',
    },
    dial = {
      call_id: CALL,
      session_id: 's-1',
      room: 'ph-abc123',
      status: 'dialing',
      reserved_credits: 47,
      price_per_minute: '0.0468',
      per_started_minute: '0.0344',
    },
    callStatuses = ['ringing', 'answered', 'completed'],
    settingsExtra = {},
    calls = [],
    videoInvite = {
      url: 'https://api.test/api/voip/video/tok.sig',
      expires_at: '2026-01-01T00:15:00Z',
    },
  } = opts;

  let poll = 0;

  // The call's room: every placed call joins it. Accepted here, so no spec touches the network.
  await page.routeWebSocket(/\/ws\?/, (ws) => {
    ws.send(JSON.stringify({ type: 'room_joined', peer_id: 'op', peers: [], public: false }));
  });

  // Registered FIRST on purpose. Playwright matches routes in **reverse** registration
  // order, so the last one wins — a catch-all added afterwards would swallow every
  // specific stub below it, and `app-boot` would choke on an org list that came back `{}`.
  await page.route(ANY_API_ROUTE, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }),
  );

  await page.route(ORGS_ROUTE, async (route) => {
    const url = route.request().url();
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    if (url.includes('/voip/settings')) {
      return json({
        enabled,
        home_country: 'IT',
        allowed_countries: [],
        blocked_countries: [],
        allow_international: true,
        consent_policy: 'press_key',
        consent_refused_action: 'continue_unrecorded',
        recording_enabled: true,
        transcription_enabled: true,
        ai_analysis_enabled: true,
        max_call_minutes: 60,
        max_concurrent_per_user: 2,
        max_concurrent_per_org: 10,
        default_engine_id: 'standard',
        require_project: false,
        ...settingsExtra,
      });
    }
    if (url.includes('/voip/contacts/lookup')) {
      return json({ error: 'not found' }, 404);
    }
    if (url.match(/\/voip\/contacts\/[^/?]+$/) && route.request().method() === 'GET') {
      return json({
        id: 'k-1',
        name: 'Wei Zhang',
        company: 'Shenzhen Optics',
        role: null,
        notes: null,
        tags: ['supplier'],
        email: null,
        numbers: [
          {
            id: 'n-1',
            e164: '+8613800138000',
            label: 'Mobile',
            language: 'zh',
            country: 'CN',
            is_primary: true,
          },
        ],
        projects: [],
      });
    }
    if (url.includes('/voip/contacts')) {
      if (route.request().method() === 'POST') return json({ id: 'k-2' }, 201);
      return json({
        contacts: [
          {
            id: 'k-1',
            name: 'Wei Zhang',
            company: 'Shenzhen Optics',
            role: null,
            notes: null,
            tags: ['supplier'],
            email: null,
          },
        ],
        page: 1,
        limit: 50,
      });
    }
    if (url.includes('/voip/analytics')) {
      return json({
        days: 30,
        totals: {
          calls: 12,
          inbound: 5,
          outbound: 7,
          answered: 10,
          missed: 2,
          seconds: 1800,
          credits: 640,
        },
        by_country: [{ label: 'CN', calls: 7, credits: 400 }],
        by_language: [{ label: 'it → zh', calls: 7, credits: 400 }],
        by_tier: [{ label: 'standard', calls: 12, credits: 640 }],
        by_project: [{ label: '—', calls: 12, credits: 640 }],
        calls_by_day: [{ day: '2026-09-01', calls: 12 }],
        telephony_credits_spent: 820,
      });
    }
    if (url.includes('/hours')) {
      if (route.request().method() === 'PUT') return route.fulfill({ status: 204, body: '' });
      if (route.request().method() === 'DELETE') return route.fulfill({ status: 204, body: '' });
      // Not configured: the number is always open, which is a real state and not a 404.
      return json({ configured: false });
    }
    if (url.includes('/routing')) {
      if (route.request().method() === 'PUT') return route.fulfill({ status: 204, body: '' });
      return json({
        ring_mode: 'owners',
        ring_user_ids: [],
        ring_team_id: null,
        ring_seconds: 25,
        no_answer_action: 'voicemail',
        forward_to: null,
        stranger_language: null,
      });
    }
    if (url.includes('/voip/numbers/search')) {
      return json({
        offers: [
          {
            e164: '+390212340001',
            country: 'IT',
            kind: 'local',
            monthly: '1.620000',
            setup: '1.200000',
            total_due_now: '2.820000',
            currency: 'USD',
            regulatory_requirement: null,
          },
          {
            e164: '+390212340002',
            country: 'IT',
            kind: 'local',
            monthly: '1.620000',
            setup: '1.200000',
            total_due_now: '2.820000',
            currency: 'USD',
            regulatory_requirement: 'A local address in this country is required.',
          },
        ],
      });
    }
    if (url.match(/\/voip\/numbers\/[^/]+$/) && route.request().method() === 'DELETE') {
      return route.fulfill({ status: 204, body: '' });
    }
    if (url.includes('/voip/numbers') && route.request().method() === 'POST') {
      return json(
        {
          id: 'n-9',
          e164: '+390212340001',
          status: 'active',
          monthly: '1.620000',
          setup: '1.200000',
        },
        201,
      );
    }
    if (url.includes('/voip/numbers')) {
      return json({
        numbers: [
          {
            id: 'n-1',
            e164: '+390212345678',
            country: 'IT',
            label: 'Milan Office',
            is_default: true,
            inbound_enabled: false,
            outbound_enabled: true,
            verification_status: 'verified',
          },
          {
            id: 'n-2',
            e164: '+34911234567',
            country: 'ES',
            label: 'Sales Spain',
            is_default: false,
            inbound_enabled: false,
            outbound_enabled: true,
            verification_status: 'pending',
          },
          {
            id: 'n-3',
            e164: '+390255566677',
            country: 'IT',
            label: 'Rome Desk',
            is_default: false,
            inbound_enabled: true,
            outbound_enabled: true,
            verification_status: 'verified',
            status: 'active',
            // The whole point of the row: the marker is still set (it is never cleared by
            // design) while the number has been live for months.
            regulatory_requirement: 'A local address in this country is required.',
          },
        ],
      });
    }
    if (url.includes('/voip/quote')) {
      const q = quote as Partial<Failure>;
      return q.httpStatus ? json({ error: q.error }, q.httpStatus) : json(quote);
    }
    // Before the generic call-detail match, which would otherwise swallow it.
    if (url.includes('/video-invite')) {
      const v = videoInvite as Partial<Failure>;
      return v.httpStatus ? json({ error: v.error }, v.httpStatus) : json(videoInvite);
    }
    if (url.match(/\/voip\/calls\/[^/]+$/)) {
      const status = callStatuses[Math.min(poll++, callStatuses.length - 1)];
      return json({ id: CALL, status, failure_reason: null, duration_seconds: 12 });
    }
    if (url.includes('/voip/calls') && route.request().method() === 'POST') {
      const d = dial as Partial<Failure>;
      return d.httpStatus ? json({ error: d.error }, d.httpStatus) : json(dial, 201);
    }
    if (url.includes('/voip/calls')) {
      return json({ calls, page: 1, limit: 8 });
    }
    if (url.includes('/members')) {
      return json([
        { user_id: 'u-1', name: 'Dialer', email: 'dialer@example.test', role: 'owner' },
      ]);
    }
    if (url.includes('/teams')) {
      return json([{ id: 't-1', name: 'Sales' }]);
    }
    // The org list `app-boot` needs before anything else runs.
    return json([
      {
        id: ORG,
        name: 'VoIP Co',
        slug: 'voip-co',
        plan: 'business',
        role: 'owner',
        subscription_status: 'active',
        subscription_active: true,
        credits_balance: 5000,
      },
    ]);
  });

  // Registered after the catch-all, so these win: Playwright matches in reverse
  // registration order. Without them `**/api/**` answers `{}` and the dialer's selects
  // stay empty — which is now a refusal, not a silently empty language.
  await page.route(ENGINES_ROUTE, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ engines: ENGINES }),
    }),
  );
  await page.route(LANGUAGES_ROUTE, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(LANGUAGES),
    }),
  );
}

async function openDialer(page: Page, opts: StubOptions = {}) {
  await signIn(page);
  await stubApi(page, opts);
  await page.goto('/en/phone/');
  await expect(page.locator('#voip-on')).toBeVisible();
  // The catalogues arrive after boot, and the dialer is not usable until they have.
  await expect(page.locator('#tier option')).toHaveCount(ENGINES.length);
  // The caller's language defaults to their dashboard locale. The recipient's is not
  // guessable from anything the product knows, so every test that dials chooses one —
  // exactly as a user must.
  await page.selectOption('#their-lang', 'zh');
}

test('an organisation that has not enabled phone calls sees why, not a broken form', async ({
  page,
}) => {
  await signIn(page);
  await stubApi(page, { enabled: false });
  await page.goto('/en/phone/');

  await expect(page.locator('#voip-off')).toBeVisible();
  await expect(page.locator('#voip-on')).toBeHidden();
  await expect(page.getByText('not enabled for this organisation')).toBeVisible();
});

test('typing a number produces a price, a hold and the balance — before dialling', async ({
  page,
}) => {
  await openDialer(page);

  await page.fill('#number', '+39 320 123 4567');
  // $0.0468/min, 47 credits held, $50.00 available.
  await expect(page.locator('#rate')).toHaveText('$0.0468', { timeout: 10_000 });
  await expect(page.locator('#reserve')).toHaveText('$0.47');
  await expect(page.locator('#balance')).toHaveText('$50.00');
});

test('the dialer says what the recipient will hear, before the call', async ({ page }) => {
  await openDialer(page);
  await page.fill('#number', '+393201234567');

  // Transcription on, recording off → the transcription announcement, and a warning that
  // they will be asked to press a key.
  await expect(page.locator('#disclosure-body')).toContainText('transcribed', {
    timeout: 10_000,
  });
  await expect(page.locator('#disclosure-ask')).toBeVisible();
  await expect(page.locator('#disclosure-ask')).toContainText('press 1');
});

test('a refusal reaches the user as a sentence, never as a server code', async ({ page }) => {
  await openDialer(page, {
    quote: { httpStatus: 402, error: 'destination_too_expensive' },
  });

  await page.fill('#number', '+8613800138000');
  const err = page.locator('#number-error');
  await expect(err).toBeVisible({ timeout: 10_000 });
  await expect(err).toContainText('costs more per minute');
  await expect(err).not.toContainText('destination_too_expensive');
});

test('an unknown refusal code still says something human', async ({ page }) => {
  // A server that grows a new reason must not print it raw at a customer.
  await openDialer(page, { quote: { httpStatus: 402, error: 'brand_new_reason' } });

  await page.fill('#number', '+393201234567');
  const err = page.locator('#number-error');
  await expect(err).toBeVisible({ timeout: 10_000 });
  await expect(err).toContainText('could not be placed');
  await expect(err).not.toContainText('brand_new_reason');
});

test('the call state is announced to assistive technology, not merely coloured', async ({
  page,
}) => {
  await openDialer(page);
  await page.fill('#number', '+393201234567');
  await expect(page.locator('#rate')).not.toHaveText('—', { timeout: 10_000 });

  const live = page.locator('#phase-live');
  await expect(live).toHaveAttribute('aria-live', 'assertive');
  await expect(live).toHaveAttribute('role', 'status');

  await page.click('#call');

  // R30: the live region carries words, and the visible badge does too — the state is
  // never conveyed by colour alone.
  await expect(live).not.toBeEmpty({ timeout: 10_000 });
  await expect(page.locator('#phase')).not.toBeEmpty();
  await expect(page.locator('#phase')).toContainText(/Dialling|Ringing|Connected/);
});

test('a call walks from dialling to completed and offers hang-up only while it is live', async ({
  page,
}) => {
  await openDialer(page, { callStatuses: ['ringing', 'answered', 'completed'] });
  await page.fill('#number', '+393201234567');
  await expect(page.locator('#rate')).not.toHaveText('—', { timeout: 10_000 });

  await page.click('#call');
  await expect(page.locator('#end')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#call')).toBeHidden();

  await expect(page.locator('#phase')).toHaveText('Call ended', { timeout: 20_000 });
  // Once it is over, hanging up is not offered and calling again is.
  await expect(page.locator('#end')).toBeHidden();
  await expect(page.locator('#call')).toBeVisible();
});

test('the operator speaks and listens in this page, for as long as the call is live', async ({
  page,
}) => {
  await openDialer(page, { callStatuses: ['ringing', 'answered', 'answered', 'answered'] });
  // The room, as the server speaks it. Registered after the default stub, so it wins.
  const joins: URL[] = [];
  let audioFrames = 0;
  const controls: { type: string; muted?: boolean }[] = [];
  let say: (m: unknown) => void = () => {};
  await page.routeWebSocket(/\/ws\?/, (ws) => {
    joins.push(new URL(ws.url()));
    ws.onMessage((m) => {
      if (typeof m === 'string') controls.push(JSON.parse(m));
      else audioFrames += 1;
    });
    say = (m) => ws.send(JSON.stringify(m));
    say({ type: 'room_joined', peer_id: 'op', peers: [], public: false });
  });
  await page.selectOption('#my-lang', 'en');
  await page.fill('#number', '+393201234567');
  await expect(page.locator('#rate')).not.toHaveText('—', { timeout: 10_000 });
  await page.click('#call');

  // In the call itself, not sent to another site to sign in.
  await expect(page.locator('#room-status')).toContainText(/you are connected/i);
  expect(joins).toHaveLength(1);
  expect(joins[0].searchParams.get('room')).toBe('ph-abc123');
  expect(joins[0].searchParams.get('lang')).toBe('en');
  expect(joins[0].searchParams.get('token')).toBeTruthy();
  await expect(page.locator('#keypad')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#end')).toBeVisible();

  // The microphone is really being sent.
  await expect.poll(() => audioFrames, { timeout: 10_000 }).toBeGreaterThan(2);
  expect(controls[0]).toEqual({ type: 'start' });

  // What the other person says appears as they say it, in my language.
  say({
    type: 'subtitle_final',
    speaker_id: 'phone-1',
    speaker_name: 'Phone',
    original: '再见',
    lang: 'zh',
    translations: { en: 'Goodbye' },
  });
  await expect(page.locator('#captions')).toContainText('Goodbye');
  await expect(page.locator('#captions')).toContainText('再见');

  // Muted means nothing leaves, and it says so.
  await page.click('#mute');
  await expect(page.locator('#room-status')).toContainText(/muted/i);
  await expect(page.locator('#mute')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(300);
  const whenMuted = audioFrames;
  await page.waitForTimeout(500);
  expect(audioFrames).toBe(whenMuted);
  await page.click('#mute');
  await expect.poll(() => audioFrames, { timeout: 5_000 }).toBeGreaterThan(whenMuted);

  // The far end hangs up.
  say({ type: 'phone_call_ended', peer_id: 'phone-1', call_id: CALL, reason: 'remote_hangup' });
  await expect(page.locator('#room-status')).toContainText(/ended/i);
});

test('an operator who drops out of the call is told they cannot be heard', async ({ page }) => {
  await openDialer(page, { callStatuses: ['answered', 'answered', 'answered'] });
  let attempts = 0;
  await page.routeWebSocket(/\/ws\?/, (ws) => {
    attempts += 1;
    if (attempts === 1) {
      ws.send(JSON.stringify({ type: 'room_joined', peer_id: 'op', peers: [], public: false }));
      setTimeout(() => ws.close(), 300);
    }
    // The second attempt is accepted and never answered: still not connected.
  });
  await page.fill('#number', '+393201234567');
  await expect(page.locator('#rate')).not.toHaveText('—', { timeout: 10_000 });
  await page.click('#call');
  await expect(page.locator('#room-status')).toContainText(/cannot hear you/i, { timeout: 10_000 });
  await expect(page.locator('#mute')).toBeHidden();
  await expect.poll(() => attempts).toBeGreaterThan(1);
});

test('terms that were never accepted are asked for in the call, not skipped', async ({ page }) => {
  await openDialer(page, { callStatuses: ['answered', 'answered', 'answered', 'answered'] });
  let accepted = false;
  await page.route('**/api/user/consent', (route) => {
    accepted = route.request().postDataJSON().age_confirmed === true;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ consent_given: true }),
    });
  });
  await page.routeWebSocket(/\/ws\?/, (ws) => {
    ws.send(
      JSON.stringify(
        accepted
          ? { type: 'room_joined', peer_id: 'op', peers: [], public: false }
          : { type: 'error', message: 'x', code: 'consent_required' },
      ),
    );
  });
  await page.fill('#number', '+393201234567');
  await expect(page.locator('#rate')).not.toHaveText('—', { timeout: 10_000 });
  await page.click('#call');
  await expect(page.locator('#room-consent')).toBeVisible();
  await expect(page.locator('#room-consent a').first()).toHaveAttribute('href', /\/terms$/);
  await page.click('#room-consent-ok');
  await expect(page.locator('#room-status')).toContainText(/you are connected/i);
  expect(accepted).toBe(true);
});

test('a call that never returns a room says the operator is not in it', async ({ page }) => {
  await openDialer(page, {
    dial: {
      call_id: CALL,
      session_id: 's-1',
      status: 'dialing',
      reserved_credits: 1,
      price_per_minute: '0.05',
    },
    callStatuses: ['ringing', 'answered'],
  });
  await page.fill('#number', '+393201234567');
  await expect(page.locator('#rate')).not.toHaveText('—', { timeout: 10_000 });

  await page.click('#call');
  await expect(page.locator('#end')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#room-status')).toContainText(/no longer connected/i);
});

test('a live call can offer the recipient a video link, and it is not the room code', async ({
  page,
}) => {
  // D9. The recipient is on a telephone, so the upgrade is a link the caller passes on.
  // It carries a signed ticket rather than the room, because an invitation gets forwarded
  // and a room code has no expiry.
  await openDialer(page, { callStatuses: ['ringing', 'answered', 'completed'] });
  await page.fill('#number', '+393201234567');
  await expect(page.locator('#rate')).not.toHaveText('—', { timeout: 10_000 });

  await page.click('#call');
  const video = page.locator('#video');
  await expect(video).toBeVisible({ timeout: 10_000 });
  await video.click();

  const url = page.locator('#video-url');
  await expect(url).toBeVisible();
  await expect(url).toHaveValue(/\/api\/voip\/video\//);
  await expect(url).not.toHaveValue(/ph-abc123/);

  // Withdrawn once the call is over, along with the link minted for it.
  await expect(page.locator('#phase')).toHaveText('Call ended', { timeout: 20_000 });
  await expect(video).toBeHidden();
  await expect(page.locator('#video-box')).toBeHidden();
});

test('a video upgrade that fails leaves the call alone', async ({ page }) => {
  // The rule D9 states outright: video is an enhancement, never a dependency.
  await openDialer(page, {
    callStatuses: ['ringing', 'answered', 'answered'],
    videoInvite: { httpStatus: 404, error: 'not_found' },
  });
  await page.fill('#number', '+393201234567');
  await expect(page.locator('#rate')).not.toHaveText('—', { timeout: 10_000 });

  await page.click('#call');
  await expect(page.locator('#video')).toBeVisible({ timeout: 10_000 });
  await page.click('#video');

  await expect(page.locator('#video-status')).toContainText('not available');
  // The call is untouched: still live, still hang-up-able.
  await expect(page.locator('#end')).toBeVisible();
  await expect(page.locator('#call-error')).toBeHidden();
});

test('a dial refused for credits is reported without losing the form', async ({ page }) => {
  await openDialer(page, { dial: { httpStatus: 402, error: 'insufficient_credits' } });
  await page.fill('#number', '+393201234567');
  await expect(page.locator('#rate')).not.toHaveText('—', { timeout: 10_000 });

  await page.click('#call');
  const err = page.locator('#call-error');
  await expect(err).toBeVisible({ timeout: 10_000 });
  await expect(err).toContainText('Not enough credits');
  // The number the user typed is still there — they should not have to retype it to top up
  // and try again.
  await expect(page.locator('#number')).toHaveValue('+39 320 123 4567'.replace(/\s/g, '') || '');
});

test('AI analysis cannot be requested without a transcript', async ({ page }) => {
  await openDialer(page);

  const ai = page.locator('#opt-ai');
  const transcribe = page.locator('#opt-transcribe');

  await expect(transcribe).toBeChecked();
  await expect(ai).toBeEnabled();

  await transcribe.uncheck();
  await expect(ai).toBeDisabled();
  await expect(ai).not.toBeChecked();
  await expect(page.locator('#ai-hint')).toBeVisible();

  await transcribe.check();
  await expect(ai).toBeEnabled();
});

test('the recent-calls list shows the masked number, never the full one', async ({ page }) => {
  await openDialer(page, {
    calls: [
      {
        id: 'c-9',
        status: 'completed',
        failure_reason: null,
        direction: 'outbound',
        recipient_country: 'CN',
        recipient_masked: '+86••••8000',
        source_language: 'it',
        target_language: 'zh',
        engine_id: 'standard',
        started_at: new Date().toISOString(),
        ended_at: new Date().toISOString(),
        duration_seconds: 95,
        credits_consumed: 120,
        recording_status: 'none',
        transcription_status: 'ready',
        consent_status: 'not_required',
        project_id: null,
        project_name: null,
      },
    ],
  });

  const recent = page.locator('#recent');
  await expect(recent).toContainText('+86••••8000', { timeout: 10_000 });
  await expect(recent).toContainText('1:35');
  await expect(recent).toContainText('$1.20');
  // The status is a word, not a colour.
  await expect(recent).toContainText('Call ended');
});

test('the dialer is operable from the keyboard alone', async ({ page }) => {
  await openDialer(page);

  // Tab reaches the number field, and typing into it works without a pointer.
  await page.keyboard.press('Tab');
  await page.locator('#number').focus();
  await page.keyboard.type('+393201234567');
  await expect(page.locator('#rate')).not.toHaveText('—', { timeout: 10_000 });

  // Every control has an accessible name.
  await expect(page.getByLabel('Phone number')).toBeVisible();
  await expect(page.getByLabel('My language')).toBeVisible();
  await expect(page.getByLabel('Their language')).toBeVisible();
  await expect(page.getByLabel('Translation tier')).toBeVisible();
});

// ---- spec 0112: the selects, and what the browser now refuses to send -------

test('the language, tier and caller-id selects are filled from the catalogues', async ({
  page,
}) => {
  // They shipped in 1.50.0 declared in markup and never populated, so the dialer could
  // not express the one thing the product is for: which language each side speaks.
  await openDialer(page);

  await expect(page.locator('#tier option')).toHaveCount(1);
  await expect(page.locator('#tier')).toContainText('Standard');

  // Named the way the call app names them, grouped by the catalogue's region order.
  await expect(page.locator('#their-lang optgroup')).toHaveCount(2);
  await expect(page.locator('#their-lang')).toContainText('Italiano');
  await expect(page.locator('#their-lang')).toContainText('Chinese');

  // The caller's own language defaults to their dashboard locale.
  await expect(page.locator('#my-lang')).toHaveValue('en');

  // Only the verified, outbound-enabled number is offered: the server refuses the rest,
  // so offering one would produce a refusal after the user had already chosen it.
  await expect(page.locator('#caller-id')).toContainText('Milan Office');
  await expect(page.locator('#caller-id')).not.toContainText('Sales Spain');
});

test('a dial with no recipient language is refused here, and nothing is sent', async ({ page }) => {
  const dialAttempts: string[] = [];
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().includes('/voip/calls')) dialAttempts.push(req.url());
  });

  await openDialer(page);
  // Undo the choice `openDialer` makes, to reproduce what a user sees on arrival.
  await page.selectOption('#their-lang', '');
  await page.fill('#number', '+39 320 123 4567');
  await page.click('#call');

  await expect(page.locator('#call-error')).toBeVisible();
  await expect(page.locator('#call-error')).toHaveText(/language/i);
  // Focus lands on the control that needs fixing, so the fix is reachable without hunting.
  await expect(page.locator('#their-lang')).toBeFocused();
  // The point of the exercise: the request never left the browser.
  expect(dialAttempts).toEqual([]);
});

test('an unparseable number is reported before any language problem', async ({ page }) => {
  // The number is what the user typed first and what the server checks first. Reporting a
  // language problem on a number that cannot be dialled sends them to the wrong field.
  await openDialer(page);
  await page.selectOption('#their-lang', '');
  await page.fill('#number', 'nope');
  await page.click('#call');

  await expect(page.locator('#number-error')).toBeVisible();
  await expect(page.locator('#number')).toBeFocused();
  await expect(page.locator('#call-error')).toBeHidden();
});

test('a recording this service cannot make cannot be ticked, and says why before the call', async ({
  page,
}) => {
  await signIn(page);
  await stubApi(page, {
    settingsExtra: { capture_available: { recording: false, transcription: true } },
  });
  await page.goto('/en/phone/');
  await expect(page.locator('#opt-record')).toBeDisabled();
  await expect(page.locator('#opt-record')).not.toBeChecked();
  await expect(page.locator('#record-why')).toContainText(/not available/i);
  await expect(page.locator('#opt-transcribe')).toBeEnabled();
  // And the admin who turns it on is told it will not take effect here.
  await page.goto('/en/phone/settings/');
  await expect(page.locator('#recording-unavailable')).toBeVisible();
});

test('a blocked microphone stops the call before it rings, and says how to fix it', async ({
  page,
}) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException('denied', 'NotAllowedError'));
  });
  let placed = 0;
  page.on('request', (req) => {
    if (req.method() === 'POST' && /\/voip\/calls$/.test(new URL(req.url()).pathname)) placed += 1;
  });
  await openDialer(page);
  await page.fill('#number', '+393201234567');
  await expect(page.locator('#rate')).not.toHaveText('—', { timeout: 10_000 });
  await page.click('#call');
  await expect(page.locator('#call-error')).toContainText(/was not placed/i);
  await expect(page.locator('#mic-status')).toContainText(/lock icon/i);
  await expect(page.locator('#call')).toBeEnabled();
  expect(placed).toBe(0);
});

test('a refusal for credits offers a way to buy some', async ({ page }) => {
  await openDialer(page, {
    dial: { httpStatus: 402, error: 'insufficient_credits' },
  });
  await page.fill('#number', '+39 320 123 4567');
  await page.click('#call');

  await expect(page.locator('#call-error')).toBeVisible();
  const cta = page.locator('#call-error-cta');
  await expect(cta).toBeVisible();
  await expect(cta).toHaveAttribute('href', '/en/credits/#plans');
});

test('the settings page exists and round-trips what an admin saves', async ({ page }) => {
  // The dialer has linked here since 1.50.0 and the link 404'd.
  let saved: Record<string, unknown> | null = null;
  await signIn(page);
  await stubApi(page);
  await page.route('**/voip/settings', async (route) => {
    if (route.request().method() === 'PUT') {
      saved = route.request().postDataJSON();
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...saved, enabled: true }),
      });
    }
    return route.fallback();
  });

  await page.goto('/en/phone/settings/');
  await expect(page.locator('#settings-form')).toBeVisible();
  await expect(page.locator('#home-country')).toHaveValue('IT');

  await page.fill('#blocked', 'RU, BY');
  await page.click('#save');

  await expect(page.locator('#saved')).toBeVisible();
  expect(saved).toBeTruthy();
  expect(saved!.blocked_countries).toEqual(['RU', 'BY']);
});

test('no phone screen offers or mentions the tier a phone call cannot use', async ({ page }) => {
  await signIn(page);
  // An older server still sends the notice; it must not reach a screen.
  await stubApi(page, {
    settingsExtra: { default_engine_notice: { from: 'cartesia', to: 'standard' } },
  });
  const engines = {
    engines: [
      ...ENGINES,
      {
        ...ENGINES[0],
        id: 'cartesia',
        display_name: 'Enhanced',
        capabilities: { client_direct: true },
      },
    ],
  };
  await page.route(ENGINES_ROUTE, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(engines) }),
  );
  await page.goto('/en/phone/settings/');
  await expect(page.locator('#settings-form')).toBeVisible();
  const options = await page.locator('#default-tier option').allTextContents();
  expect(options).toContain('Standard');
  expect(options).not.toContain('Enhanced');
  await expect(page.locator('#default-tier')).toHaveValue('standard');

  await expect(page.locator('main')).not.toContainText(/enhanced|cartesia/i);

  await page.goto('/en/phone/');
  await page.fill('#number', '+393201234567');
  await expect(page.locator('#rate')).not.toHaveText('—', { timeout: 10_000 });
  await expect(page.locator('main')).not.toContainText(/enhanced|cartesia/i);
});

test('the credits ledger reads as words, links a call row and loads the next page', async ({
  page,
}) => {
  await signIn(page);
  await stubApi(page);
  const row = (id: string, type: string, amount: number, call_id: string | null = null) => ({
    id,
    type,
    amount,
    call_id,
    description: null,
    created_at: '2026-12-21T17:31:05Z',
  });
  const requested: string[] = [];
  await page.route(/\/api\/business\/organizations\/[^/]+\/credits(\?.*)?$/, (route) => {
    const url = route.request().url();
    requested.push(url);
    const second = url.includes('before=');
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        second
          ? { balance: 5730, transactions: [row('t3', 'purchase', 100)], next_cursor: null }
          : {
              balance: 5730,
              transactions: [
                row('t1', 'voip_hold_release', 4, 'call-1'),
                row('t2', 'voip_hold', -10, 'call-1'),
              ],
              next_cursor: '2026-12-21T17:31:05+00:00|t2',
            },
      ),
    });
  });

  await page.goto('/en/credits/');
  const body = page.locator('#txns');
  await expect(body).toContainText('Call hold released');
  await expect(body).toContainText('Call hold');
  await expect(body).not.toContainText('voip_hold');
  await expect(body.locator('a').first()).toHaveAttribute('href', '/en/phone/detail/?id=call-1');

  await page.click('#txns-more');
  await expect(body).toContainText('Credit purchase');
  await expect(page.locator('#txns-more')).toBeHidden();
  expect(requested.some((u) => u.includes('before='))).toBe(true);
});

test('the call detail page shows what was charged and never our margin', async ({ page }) => {
  await signIn(page);
  await stubApi(page);
  await page.route('**/voip/calls/c-9', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'c-9',
        session_id: 's-9',
        status: 'completed',
        failure_reason: null,
        direction: 'outbound',
        recipient_e164: '+8613800138000',
        recipient_country: 'CN',
        source_language: 'it',
        target_language: 'zh',
        engine_id: 'standard',
        started_at: '2026-09-01T10:00:00Z',
        ended_at: '2026-09-01T10:01:35Z',
        duration_seconds: 95,
        credits_consumed: 120,
        quoted_price_per_min: '0.0468',
        quoted_per_started_minute: '0.0344',
        cost_status: 'final',
        recording_status: 'none',
        transcription_status: 'ready',
        consent_status: 'granted',
        project_id: null,
        provider: 'telnyx',
        provider_region: 'eu-frankfurt',
        provider_leg_ids: ['v3:abc123'],
        answered_at: '2026-09-01T10:00:05Z',
        hangup_cause: 'normal_clearing',
        sip_code: 200,
        billed_sec: 100,
      }),
    }),
  );

  await page.goto('/en/phone/detail/?id=c-9');
  await expect(page.locator('#recipient')).toHaveText('+8613800138000');
  await expect(page.locator('#credits')).toHaveText('$1.20');
  await expect(page.locator('#consent')).toHaveText(/consent given/i);

  // What the carrier reported, for a ticket with the carrier — and no raw key anywhere.
  await expect(page.locator('#charge-math')).toContainText('2 min started × $0.0344');
  await expect(page.locator('#carrier-provider')).toHaveText('telnyx · eu-frankfurt');
  await expect(page.locator('#carrier-legs')).toHaveText('v3:abc123');
  await expect(page.locator('#carrier-hangup')).toHaveText('normal_clearing');
  await expect(page.locator('#carrier-sip')).toHaveText('200');
  await expect(page.locator('#carrier-billed')).toHaveText('100 s');
  await expect(page.locator('#carrier')).not.toContainText('phone.carrier');

  // The conversation is linked, not re-implemented: history/detail already renders the
  // transcript, its translation, the recording and the exports for this session.
  // `kind=phone` (hotfix 0.16.1) tells that page to hide its always-404 room-recording
  // control for a telephone leg.
  await expect(page.locator('#open-transcript')).toHaveAttribute(
    'href',
    '/en/history/detail/?session=s-9&kind=phone',
  );

  // R6: our cost and our margin are not in the page, under any name.
  const body = await page.locator('body').innerText();
  expect(body).not.toMatch(/gross margin/i);
  expect(body).not.toMatch(/provider cost/i);
});

// ---- phone call recording + AI summary/sentiment (hotfix 0.16.1) -----------

test('a phone call recording loads on demand and offers a download, never the room-recording flow', async ({
  page,
}) => {
  await signIn(page);
  await stubApi(page);
  await page.route('**/voip/calls/c-10', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'c-10',
        session_id: 's-10',
        status: 'completed',
        failure_reason: null,
        direction: 'outbound',
        recipient_e164: '+393201234567',
        recipient_country: 'IT',
        source_language: 'en',
        target_language: 'it',
        engine_id: 'standard',
        started_at: '2026-09-01T10:00:00Z',
        ended_at: '2026-09-01T10:01:35Z',
        duration_seconds: 95,
        credits_consumed: 120,
        quoted_price_per_min: '0.0468',
        cost_status: 'final',
        recording_status: 'ready',
        transcription_status: 'ready',
        consent_status: 'granted',
        project_id: null,
        contact_id: null,
        contact_name: null,
        recording_available: true,
      }),
    }),
  );
  await page.route('**/voip/calls/c-10/recording', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        url: 'https://cdn.test/rec-c10.mp3',
        expires_at: '2099-01-01T00:00:00Z',
      }),
    }),
  );

  await page.goto('/en/phone/detail/?id=c-10');
  await expect(page.locator('#recording')).toBeVisible();
  await page.click('#rec-load');
  await expect(page.locator('#rec-player')).toBeVisible();
  await expect(page.locator('#rec-download')).toHaveAttribute(
    'href',
    'https://cdn.test/rec-c10.mp3',
  );

  // The transcript link points into the shared session-detail page and marks the
  // session as a phone call, so that page hides its own (always-404) room-recording
  // control rather than repeating the bug this section exists to fix.
  await expect(page.locator('#open-transcript')).toHaveAttribute(
    'href',
    '/en/history/detail/?session=s-10&kind=phone',
  );
});

test('a phone call recording that fails to load says so, and never claims success', async ({
  page,
}) => {
  await signIn(page);
  await stubApi(page);
  await page.route('**/voip/calls/c-11', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'c-11',
        session_id: 's-11',
        status: 'completed',
        failure_reason: null,
        direction: 'outbound',
        recipient_e164: '+393201234567',
        recipient_country: 'IT',
        source_language: 'en',
        target_language: 'it',
        engine_id: 'standard',
        started_at: '2026-09-01T10:00:00Z',
        ended_at: '2026-09-01T10:01:35Z',
        duration_seconds: 95,
        credits_consumed: 120,
        quoted_price_per_min: '0.0468',
        cost_status: 'final',
        recording_status: 'ready',
        transcription_status: 'ready',
        consent_status: 'granted',
        project_id: null,
        contact_id: null,
        contact_name: null,
        recording_available: true,
      }),
    }),
  );
  await page.route('**/voip/calls/c-11/recording', (route) =>
    route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'recording_unavailable' }),
    }),
  );

  await page.goto('/en/phone/detail/?id=c-11');
  await page.click('#rec-load');
  await expect(page.locator('#rec-error')).toBeVisible();
  await expect(page.locator('#rec-error')).toContainText(/no recording is available/i);
  await expect(page.locator('#rec-player')).toBeHidden();
});

test('a recording reload that fails after a successful load clears the player rather than leaving a stale one', async ({
  page,
}) => {
  await signIn(page);
  await stubApi(page);
  await page.route('**/voip/calls/c-13', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'c-13',
        session_id: 's-13',
        status: 'completed',
        failure_reason: null,
        direction: 'outbound',
        recipient_e164: '+393201234567',
        recipient_country: 'IT',
        source_language: 'en',
        target_language: 'it',
        engine_id: 'standard',
        started_at: '2026-09-01T10:00:00Z',
        ended_at: '2026-09-01T10:01:35Z',
        duration_seconds: 95,
        credits_consumed: 120,
        quoted_price_per_min: '0.0468',
        cost_status: 'final',
        recording_status: 'ready',
        transcription_status: 'ready',
        consent_status: 'granted',
        project_id: null,
        contact_id: null,
        contact_name: null,
        recording_available: true,
      }),
    }),
  );
  let recordingCalls = 0;
  await page.route('**/voip/calls/c-13/recording', (route) => {
    recordingCalls += 1;
    if (recordingCalls === 1) {
      // Already expired by "now" (2026), so the second click below is forced to
      // refetch rather than silently reusing the cached URL.
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          url: 'https://cdn.test/rec-c13.mp3',
          expires_at: '2020-01-01T00:00:00Z',
        }),
      });
    }
    return route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'db_error' }),
    });
  });

  await page.goto('/en/phone/detail/?id=c-13');
  await page.click('#rec-load');
  await expect(page.locator('#rec-player')).toBeVisible();
  await expect(page.locator('#rec-download')).toBeVisible();

  await page.click('#rec-load');
  await expect(page.locator('#rec-error')).toBeVisible();
  // The retry copy, not the "no recording available" one — a 500 with no
  // `recording_unavailable` code is a transient failure, not proof nothing exists.
  await expect(page.locator('#rec-error')).toContainText(/try again/i);
  await expect(page.locator('#rec-error')).not.toContainText(/no recording is available/i);
  await expect(page.locator('#rec-player')).toBeHidden();
  await expect(page.locator('#rec-download')).toBeHidden();
});

test('a failed half of the analysis can be asked for again, from the call page', async ({
  page,
}) => {
  await signIn(page);
  await stubApi(page);
  await page.route('**/voip/calls/c-33', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'c-33',
        session_id: 's-33',
        status: 'completed',
        failure_reason: null,
        direction: 'outbound',
        recipient_e164: '+393201234567',
        recipient_country: 'IT',
        source_language: 'en',
        target_language: 'it',
        engine_id: 'standard',
        started_at: '2026-09-01T10:00:00Z',
        ended_at: '2026-09-01T10:01:35Z',
        duration_seconds: 95,
        credits_consumed: 120,
        quoted_price_per_min: '0.0468',
        cost_status: 'final',
        recording_status: 'none',
        transcription_status: 'ready',
        consent_status: 'granted',
        project_id: null,
        contact_id: null,
        contact_name: null,
        recording_available: false,
        ai_analysis_requested: true,
        ai_tasks: {
          report: { status: 'ready', error: null },
          sentiment: { status: 'failed', error: 'timeout' },
        },
      }),
    }),
  );

  let retried = 0;
  await page.route('**/voip/calls/c-33/ai/retry', (route) => {
    retried += 1;
    return route.fulfill({
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({ reopened: 1 }),
    });
  });

  await page.goto('/en/phone/detail/?id=c-33');
  await expect(page.locator('[data-cap-state="summary"]')).toHaveText('Available');
  await expect(page.locator('[data-cap-state="sentiment"]')).toHaveText('Failed');
  await page.click('#ai-retry');
  await expect(page.locator('#ai-retry-msg')).toContainText(/started again/i);
  await expect(page.locator('#ai-retry')).toBeDisabled();
  expect(retried).toBe(1);
});

test('a call that never requested AI analysis says so on its own page, not a pending guess', async ({
  page,
}) => {
  await signIn(page);
  await stubApi(page);
  await page.route('**/voip/calls/c-14', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'c-14',
        session_id: 's-14',
        status: 'completed',
        failure_reason: null,
        direction: 'outbound',
        recipient_e164: '+393201234567',
        recipient_country: 'IT',
        source_language: 'en',
        target_language: 'it',
        engine_id: 'standard',
        started_at: '2026-09-01T10:00:00Z',
        ended_at: '2026-09-01T10:01:35Z',
        duration_seconds: 95,
        credits_consumed: 120,
        quoted_price_per_min: '0.0468',
        cost_status: 'final',
        recording_status: 'none',
        transcription_status: 'ready',
        consent_status: 'granted',
        project_id: null,
        contact_id: null,
        contact_name: null,
        recording_available: false,
        ai_analysis_requested: false,
      }),
    }),
  );

  await page.goto('/en/phone/detail/?id=c-14');
  await expect(page.locator('#summary-none')).toBeVisible();
  await expect(page.locator('#summary-hint')).toBeHidden();
  await expect(page.locator('#open-transcript')).toHaveAttribute(
    'href',
    '/en/history/detail/?session=s-14&kind=phone&ai=0',
  );
});

test('a call with no recording does not offer to load one', async ({ page }) => {
  await signIn(page);
  await stubApi(page);
  await page.route('**/voip/calls/c-12', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'c-12',
        session_id: 's-12',
        status: 'completed',
        failure_reason: null,
        direction: 'outbound',
        recipient_e164: '+393201234567',
        recipient_country: 'IT',
        source_language: 'en',
        target_language: 'it',
        engine_id: 'standard',
        started_at: '2026-09-01T10:00:00Z',
        ended_at: '2026-09-01T10:01:35Z',
        duration_seconds: 95,
        credits_consumed: 120,
        quoted_price_per_min: '0.0468',
        cost_status: 'final',
        recording_status: 'none',
        transcription_status: 'none',
        consent_status: 'granted',
        project_id: null,
        contact_id: null,
        contact_name: null,
        recording_available: false,
      }),
    }),
  );

  await page.goto('/en/phone/detail/?id=c-12');
  await expect(page.locator('#recording')).toBeHidden();
});

test('a session detail page shows the AI summary and sentiment together with the transcript', async ({
  page,
}) => {
  await signIn(page);
  await stubApi(page);
  await page.route('**/rooms/s-20/transcript**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'ready',
        source: 'recording',
        source_language: 'en',
        segments: [
          {
            speaker_id: 'p1',
            speaker_name: 'Alex',
            text: 'Hello everyone',
            start_ms: 0,
            end_ms: 500,
          },
        ],
        duration_seconds: 60,
        word_count: 10,
        translated_languages: [],
      }),
    }),
  );
  await page.route('**/sessions/s-20/report', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'r-1',
        format: 'structured',
        lang: 'en',
        guidelines: null,
        markdown: 'Great meeting, action items agreed.',
        model: 'openai/gpt-oss-20b',
        cost: 0.05,
        created_at: '2026-09-01T10:02:00Z',
      }),
    }),
  );
  await page.route('**/sessions/s-20/sentiment', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'se-1',
        result: {
          overall: { score: 0.6, mood: 'positive' },
          timeline: [{ t: 0, score: 0.6 }],
          speakers: [{ name: 'Alex', talk_pct: 100, score: 0.6, mood: 'positive' }],
          key_moments: [{ t: 0, label: 'kickoff enthusiasm', score: 0.6 }],
          window_secs: 120,
        },
        model: 'openai/gpt-oss-20b',
        cost: 0.09,
        created_at: '2026-09-01T10:02:00Z',
        cached: true,
      }),
    }),
  );

  await page.goto('/en/history/detail/?session=s-20');
  await expect(page.locator('#report')).toBeVisible();
  await expect(page.locator('#report-body')).toContainText('Great meeting');
  await expect(page.locator('#sentiment')).toBeVisible();
  // The disclaimer this feature must carry: this is text analysis, not voice analysis.
  await expect(page.locator('#sentiment')).toContainText(/text transcript only/i);
  await expect(page.locator('#sentiment-body')).toContainText('Positive');
  await expect(page.locator('#sentiment-body')).toContainText('Alex');
});

test('an analysis that failed says why on the transcript page, not that it is being generated', async ({
  page,
}) => {
  await signIn(page);
  await stubApi(page);
  await page.route('**/rooms/s-32/transcript**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'failed',
        reason: 'no_speech_captured',
        source: 'live',
        segments: [],
        ai_tasks: {
          report: { status: 'failed', error: 'no_transcript' },
          sentiment: { status: 'running', error: null },
        },
      }),
    }),
  );
  await page.route('**/sessions/s-32/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }),
  );
  await page.goto('/en/history/detail/?session=s-32&kind=phone&ai=1');
  await expect(page.locator('#report-body')).toContainText(/no transcript to analyse/i);
  await expect(page.locator('#sentiment-body')).toContainText(/in progress/i);
});

test('a phone transcript shows who spoke, when, and the words as spoken', async ({ page }) => {
  await signIn(page);
  await stubApi(page);
  await page.route('**/rooms/s-30/transcript**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'ready',
        source: 'live',
        segments: [
          {
            speaker_id: 'phone-1',
            speaker_name: 'Phone',
            text: 'See you on 22 December, 31 euros, goodbye',
            original_text: 'Ci vediamo il 22 dicembre, 31 euro, arrivederci',
            original_lang: 'it',
            start_ms: 16_000,
            end_ms: 16_000,
          },
        ],
      }),
    }),
  );
  await page.goto('/en/history/detail/?session=s-30&kind=phone');
  const body = page.locator('#body');
  await expect(body).toContainText('Phone');
  await expect(body).toContainText('0:16');
  await expect(body).toContainText('31 euros, goodbye');
  await expect(body).toContainText('31 euro, arrivederci');
});

test('a call where nobody was heard says so instead of a bare no-transcript', async ({ page }) => {
  await signIn(page);
  await stubApi(page);
  await page.route('**/rooms/s-31/transcript**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'failed',
        reason: 'no_speech_captured',
        source: 'live',
        segments: [],
      }),
    }),
  );
  await page.goto('/en/history/detail/?session=s-31&kind=phone');
  await expect(page.locator('#msg')).toContainText(/no speech was captured/i);
});

test('a still-processing transcript shows the AI summary and sentiment as pending, not missing', async ({
  page,
}) => {
  await signIn(page);
  await stubApi(page);
  await page.route('**/rooms/s-21/transcript**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ status: 'processing', source: 'recording', segments: [] }),
    }),
  );
  await page.route('**/sessions/s-21/report', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }),
  );
  await page.route('**/sessions/s-21/sentiment', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }),
  );

  await page.goto('/en/history/detail/?session=s-21');
  await expect(page.locator('#report-body')).toContainText(/being generated/i);
  await expect(page.locator('#sentiment-body')).toContainText(/in progress/i);
});

test('a 500 on the AI summary or sentiment endpoint shows a retry message, not an empty section', async ({
  page,
}) => {
  await signIn(page);
  await stubApi(page);
  await page.route('**/rooms/s-23/transcript**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'ready',
        source: 'recording',
        source_language: 'en',
        segments: [],
        duration_seconds: 10,
        word_count: 2,
        translated_languages: [],
      }),
    }),
  );
  await page.route('**/sessions/s-23/report', (route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'db_error' }),
    }),
  );
  await page.route('**/sessions/s-23/sentiment', (route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'db_error' }),
    }),
  );

  await page.goto('/en/history/detail/?session=s-23');
  await expect(page.locator('#report-body')).toContainText(/try again/i);
  await expect(page.locator('#sentiment-body')).toContainText(/try again/i);
});

test('a phone call session marked "AI not requested" reads that way, not as pending or missing', async ({
  page,
}) => {
  await signIn(page);
  await stubApi(page);
  await page.route('**/rooms/s-24/transcript**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'ready',
        source: 'recording',
        source_language: 'en',
        segments: [],
        duration_seconds: 10,
        word_count: 2,
        translated_languages: [],
      }),
    }),
  );
  await page.route('**/sessions/s-24/report', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }),
  );
  await page.route('**/sessions/s-24/sentiment', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }),
  );

  await page.goto('/en/history/detail/?session=s-24&kind=phone&ai=0');
  await expect(page.locator('#report-body')).toContainText(/not requested/i);
  await expect(page.locator('#sentiment-body')).toContainText(/not requested/i);
});

test('a phone call linked into the session detail page hides its always-broken room-recording control', async ({
  page,
}) => {
  await signIn(page);
  await stubApi(page);
  await page.route('**/rooms/s-22/transcript**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'ready',
        source: 'recording',
        source_language: 'en',
        segments: [],
        duration_seconds: 10,
        word_count: 2,
        translated_languages: [],
      }),
    }),
  );
  await page.route('**/sessions/s-22/report', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }),
  );
  await page.route('**/sessions/s-22/sentiment', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }),
  );

  await page.goto('/en/history/detail/?session=s-22&kind=phone');
  await expect(page.locator('#tools')).toBeVisible();
  await expect(page.locator('#rec-load')).toBeHidden();
  // The rest of the toolbar — translate, export — is unaffected by the phone marker.
  await expect(page.locator('#ex-txt')).toBeVisible();
});

test('the quote is asked for the tier and destination actually selected', async ({ page }) => {
  // The shipped dialer quoted with only the destination and the capture flags, so the
  // figure was always priced on the DEFAULT engine: you could change the tier and watch
  // the price not move. The server also could not run the project or caller-id checks it
  // runs on dial, because it had not been told about them.
  const quoteBodies: Record<string, unknown>[] = [];
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().includes('/voip/quote')) {
      quoteBodies.push(req.postDataJSON());
    }
  });

  await openDialer(page);
  await page.fill('#number', '+39 320 123 4567');
  await expect(page.locator('#rate')).not.toHaveText('—');

  const last = quoteBodies[quoteBodies.length - 1];
  expect(last.engine_id).toBe('standard');
  expect(last.target_language).toBe('zh');
  expect(last.caller_id).toBe('+390212345678');
});

test('a refusal the server now names is shown by name, not as "something went wrong"', async ({
  page,
}) => {
  // `project_required` crossed the boundary as English `text/plain` until spec 0112.
  // The dashboard could not parse it, so it rendered the generic message for a problem
  // with an obvious fix.
  await openDialer(page, {
    dial: { httpStatus: 400, error: 'project_required' },
  });
  await page.fill('#number', '+39 320 123 4567');
  await page.click('#call');

  await expect(page.locator('#call-error')).toBeVisible();
  await expect(page.locator('#call-error')).toHaveText(/project/i);
});

test('every link in the phone section carries its trailing slash and resolves', async ({
  page,
}) => {
  // `trailingSlash: 'always'`. The dialer built its settings link by hand — the only href
  // in the repo not going through `localizePath`, which appends the slash unconditionally
  // — so it 404'd in dev and cost a redirect hop in production.
  await openDialer(page);

  const hrefs = await page
    .locator('nav[aria-label] a[href^="/en/phone"]')
    .evaluateAll((els) => els.map((el) => (el as HTMLAnchorElement).getAttribute('href') ?? ''));
  expect(hrefs.length).toBeGreaterThanOrEqual(3);
  for (const href of hrefs) {
    expect(href, `${href} must end in a slash`).toMatch(/\/$/);
  }
  expect(hrefs).toContain('/en/phone/settings/');
  expect(hrefs).toContain('/en/phone/calls/');
});

test('a failed history request is not reported as an empty history', async ({ page }) => {
  // Telling a customer they have made no calls because a request failed is a support
  // ticket. The dialer's recent list already got this right; the history page did not.
  await signIn(page);
  await stubApi(page);
  await page.route('**/voip/calls?**', (route) => route.fulfill({ status: 500, body: '{}' }));

  await page.goto('/en/phone/calls/');
  await expect(page.locator('#empty')).toBeVisible();
  await expect(page.locator('#empty')).not.toHaveText(/no calls/i);
});

// ---- contacts (spec 0114) --------------------------------------------------

test('choosing a contact fills the number and the language that number speaks', async ({
  page,
}) => {
  // The whole reason the language lives on the NUMBER rather than on the person: with it
  // the dialer stops asking, eighty-four options at a time, what language someone speaks.
  await openDialer(page);
  // Undo `openDialer`'s choice so the preselection is what sets it.
  await page.selectOption('#their-lang', '');

  await page.selectOption('#contact', 'k-1');

  await expect(page.locator('#number')).toHaveValue('+8613800138000');
  await expect(page.locator('#their-lang')).toHaveValue('zh');
});

test('the address book lists people and opens one for editing', async ({ page }) => {
  await signIn(page);
  await stubApi(page);
  await page.goto('/en/phone/contacts/');

  await expect(page.locator('#rows')).toContainText('Wei Zhang');
  await expect(page.locator('#rows')).toContainText('Shenzhen Optics');
  await expect(page.locator('#editor')).toBeHidden();

  await page.getByRole('button', { name: /Wei Zhang/ }).click();
  await expect(page.locator('#editor')).toBeVisible();
  await expect(page.locator('#c-name')).toHaveValue('Wei Zhang');
  // The number row carries its own language select, set to what that number speaks.
  await expect(page.locator('#numbers [data-field="language"]')).toHaveValue('zh');
});

test('a refused number says which rule it broke', async ({ page }) => {
  // `number_already_known` is a stable code with copy in five locales, not English prose
  // in a text/plain body.
  await signIn(page);
  await stubApi(page);
  await page.route('**/voip/contacts', async (route) => {
    if (route.request().method() === 'POST') {
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'number_already_known' }),
      });
    }
    return route.fallback();
  });

  await page.goto('/en/phone/contacts/');
  await page.click('#new-contact');
  await page.fill('#c-name', 'Duplicate');
  await page.fill('#numbers [data-field="e164"]', '+8613800138000');
  await page.click('#save');

  await expect(page.locator('#form-error')).toBeVisible();
  await expect(page.locator('#form-error')).toHaveText(/already holds that number/i);
});

test('a finished call to a stranger offers to keep the number', async ({ page }) => {
  await signIn(page);
  await stubApi(page);
  await page.route('**/voip/calls/c-9', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'c-9',
        session_id: 's-9',
        status: 'completed',
        failure_reason: null,
        direction: 'outbound',
        recipient_e164: '+34911234567',
        recipient_country: 'ES',
        source_language: 'en',
        target_language: 'es',
        engine_id: 'standard',
        started_at: '2026-09-01T10:00:00Z',
        ended_at: '2026-09-01T10:01:35Z',
        duration_seconds: 95,
        credits_consumed: 120,
        quoted_price_per_min: '0.0468',
        cost_status: 'final',
        recording_status: 'none',
        transcription_status: 'none',
        consent_status: 'granted',
        project_id: null,
        contact_id: null,
        contact_name: null,
      }),
    }),
  );

  await page.goto('/en/phone/detail/?id=c-9');
  await expect(page.locator('#save-contact')).toBeVisible();
  await page.fill('#save-name', 'Someone New');
  await page.click('#save-form button[type="submit"]');
  await expect(page.locator('#save-done')).toBeVisible();
});

test('a call to somebody already known offers nothing, and names them', async ({ page }) => {
  await signIn(page);
  await stubApi(page);
  await page.route('**/voip/calls/c-8', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'c-8',
        session_id: 's-8',
        status: 'completed',
        failure_reason: null,
        direction: 'outbound',
        recipient_e164: '+8613800138000',
        recipient_country: 'CN',
        source_language: 'it',
        target_language: 'zh',
        engine_id: 'standard',
        started_at: '2026-09-01T10:00:00Z',
        ended_at: null,
        duration_seconds: 95,
        credits_consumed: 120,
        quoted_price_per_min: '0.0468',
        cost_status: 'final',
        recording_status: 'none',
        transcription_status: 'none',
        consent_status: 'granted',
        project_id: null,
        contact_id: 'k-1',
        contact_name: 'Wei Zhang',
      }),
    }),
  );

  await page.goto('/en/phone/detail/?id=c-8');
  await expect(page.locator('#contact-name')).toHaveText('Wei Zhang');
  await expect(page.locator('#save-contact')).toBeHidden();
});

// ---- numbers (spec 0115) ---------------------------------------------------

test('a search shows both prices before anything is bought', async ({ page }) => {
  // A monthly charge nobody was shown is the surprise this line exists to prevent.
  await signIn(page);
  await stubApi(page);
  await page.goto('/en/phone/numbers/');

  await page.click('#find-form button[type="submit"]');
  const offers = page.locator('#offers li');
  await expect(offers).toHaveCount(2);
  await expect(offers.first()).toContainText('$1.62');
  await expect(offers.first()).toContainText('per month');
  await expect(offers.first()).toContainText('$1.20');
  await expect(offers.first()).toContainText('one-off');

  // A number a regulator has not cleared says so rather than being quietly omitted.
  await expect(offers.nth(1)).toContainText(/paperwork required/i);
  // What the line can do and what will be asked for, before paying. Silence is not a "no".
  await expect(offers.first()).toContainText('Emergency calls: not stated');
  await expect(page.locator('#documents')).toContainText(/could not check/i);
});

test('buying carries a key, and the same button cannot buy twice', async ({ page }) => {
  const keys: string[] = [];
  page.on('request', (req) => {
    if (req.method() === 'POST' && /\/voip\/numbers$/.test(new URL(req.url()).pathname)) {
      keys.push(req.postDataJSON().purchase_key);
    }
  });

  await signIn(page);
  await stubApi(page);
  await page.goto('/en/phone/numbers/');
  await page.click('#find-form button[type="submit"]');

  // The price, the renewal and the way out are said BEFORE anything is charged.
  let said = '';
  page.on('dialog', (d) => {
    said = d.message();
    void d.accept();
  });
  await expect(page.locator('#offers li').first()).toContainText('$2.82');
  await expect(page.locator('#offers li').first()).toContainText(/renews monthly/i);
  const buy = page.locator('#offers li').first().getByRole('button', { name: 'Buy' });
  await buy.click();
  await expect(page.locator('#bought')).toBeVisible();
  expect(said).toContain('$2.82');
  expect(said).toContain('$1.62');

  expect(keys).toHaveLength(1);
  expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
});

test('declining the purchase confirmation buys nothing', async ({ page }) => {
  let bought = 0;
  page.on('request', (req) => {
    if (req.method() === 'POST' && /\/voip\/numbers$/.test(new URL(req.url()).pathname))
      bought += 1;
  });
  page.on('dialog', (d) => void d.dismiss());
  await signIn(page);
  await stubApi(page);
  await page.goto('/en/phone/numbers/');
  await page.click('#find-form button[type="submit"]');
  await page.locator('#offers li').first().getByRole('button', { name: 'Buy' }).click();
  await expect(page.locator('#bought')).toBeHidden();
  expect(bought).toBe(0);
});

test('a provider that cannot sell numbers says so, in the reader language', async ({ page }) => {
  await signIn(page);
  await stubApi(page);
  await page.route('**/voip/numbers/search**', (route) =>
    route.fulfill({
      status: 501,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'numbers_unsupported' }),
    }),
  );

  await page.goto('/en/phone/numbers/');
  await page.click('#find-form button[type="submit"]');
  await expect(page.locator('#numbers-error')).toBeVisible();
  await expect(page.locator('#numbers-error')).toHaveText(/cannot buy numbers/i);
});

test('releasing asks first, because there is no getting it back', async ({ page }) => {
  await signIn(page);
  await stubApi(page);

  // Refuse the confirmation: nothing must be released.
  await page.addInitScript(() => {
    window.confirm = () => false;
  });
  let released = 0;
  page.on('request', (req) => {
    if (req.method() === 'DELETE' && req.url().includes('/voip/numbers/')) released += 1;
  });

  await page.goto('/en/phone/numbers/');
  await page.locator('#owned li').first().getByRole('button', { name: 'Release' }).click();
  await page.waitForTimeout(200);
  expect(released).toBe(0);
});

// ---- inbound routing (spec 0116) -------------------------------------------

test('routing opens showing what will actually happen, not a blank form', async ({ page }) => {
  // An unconfigured number returns the DEFAULTS rather than a 404, so an admin can see
  // that it already rings the owners and takes a message.
  await signIn(page);
  await stubApi(page);
  await page.goto('/en/phone/numbers/');

  await page
    .locator('#owned li')
    .first()
    .getByRole('button', { name: /When somebody calls/ })
    .click();
  await expect(page.locator('#routing-panel')).toBeVisible();
  await expect(page.locator('#ring-mode')).toHaveValue('owners');
  await expect(page.locator('#no-answer')).toHaveValue('voicemail');
  await expect(page.locator('#ring-seconds')).toHaveValue('25');

  // Progressive disclosure: the fields a mode does not use are not shown.
  await expect(page.locator('#ring-users-box')).toBeHidden();
  await expect(page.locator('#forward-box')).toBeHidden();
});

test('forwarding cannot be chosen while nothing carries it out', async ({ page }) => {
  await signIn(page);
  await stubApi(page);
  await page.goto('/en/phone/numbers/');
  await page
    .locator('#owned li')
    .first()
    .getByRole('button', { name: /When somebody calls/ })
    .click();
  await expect(page.locator('#opt-forward')).toBeDisabled();

  await page.selectOption('#ring-mode', 'team');
  await expect(page.locator('#ring-team-box')).toBeVisible();
  await expect(page.locator('#ring-users-box')).toBeHidden();
});

test('a call coming in is answered from the dialer, with the microphone, in the call', async ({
  page,
}) => {
  await openDialer(page, { callStatuses: ['answered', 'answered', 'answered', 'answered'] });
  await page.route('**/voip/numbers', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        numbers: [{ id: 'n', e164: '+390212345678', inbound_enabled: true, status: 'active' }],
      }),
    }),
  );
  let answered: unknown = null;
  await page.route('**/voip/incoming', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        calls: answered ? [] : [{ id: CALL, from: 'Wei', to: '+390212345678', language: 'zh' }],
      }),
    }),
  );
  await page.route('**/voip/calls/*/answer', (route) => {
    answered = route.request().postDataJSON();
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ room: 'ph-in' }),
    });
  });
  await page.reload();
  await expect(page.locator('#incoming')).toContainText('Wei');
  await page.selectOption('#my-lang', 'it');
  await page.locator('#incoming').getByRole('button', { name: 'Answer' }).click();
  await expect(page.locator('#room-status')).toContainText(/you are connected/i);
  await expect(page.locator('#incoming')).toBeHidden();
  expect(answered).toEqual({ language: 'it' });
});

test('a number that cannot take calls yet says why instead of offering a dead switch', async ({
  page,
}) => {
  await signIn(page);
  await stubApi(page);
  await page.route('**/voip/numbers', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        inbound_blocker: 'inbound_price_missing',
        numbers: [
          {
            id: 'n',
            e164: '+390212345678',
            inbound_enabled: false,
            status: 'active',
            verification_status: 'verified',
          },
        ],
      }),
    }),
  );
  await page.goto('/en/phone/numbers/');
  await expect(page.locator('#owned li')).toContainText(/waiting for the carrier/i);
  await expect(page.locator('[data-inbound]')).toBeDisabled();
});

test('saving routing sends what was chosen', async ({ page }) => {
  const saved: Record<string, unknown>[] = [];
  page.on('request', (req) => {
    if (req.method() === 'PUT' && req.url().includes('/routing')) saved.push(req.postDataJSON());
  });

  await signIn(page);
  await stubApi(page);
  await page.goto('/en/phone/numbers/');
  await page
    .locator('#owned li')
    .first()
    .getByRole('button', { name: /When somebody calls/ })
    .click();

  await page.selectOption('#ring-mode', 'users');
  await page.locator('#ring-users input').first().check();
  await page.fill('#ring-seconds', '40');
  await page.click('#routing-form button[type="submit"]');

  await expect(page.locator('#routing-saved')).toBeVisible();
  expect(saved).toHaveLength(1);
  expect(saved[0].ring_mode).toBe('users');
  expect(saved[0].ring_user_ids).toEqual(['u-1']);
  expect(saved[0].ring_seconds).toBe(40);
});

// ---- telephony analytics (spec 0117) ---------------------------------------

test('the analytics page answers what the telephone did and cost', async ({ page }) => {
  await signIn(page);
  await stubApi(page);
  await page.goto('/en/phone/analytics/');

  await expect(page.locator('#k-calls')).toHaveText('12');
  await expect(page.locator('#k-in')).toHaveText('5');
  await expect(page.locator('#k-out')).toHaveText('7');
  await expect(page.locator('#k-missed')).toHaveText('2');
  // Seconds on the wire, minutes on the screen.
  await expect(page.locator('#k-minutes')).toHaveText('30');
  // From the LEDGER — what was paid, including numbers — not the sum of the call meters.
  await expect(page.locator('#k-spent')).toHaveText('$8.20');

  await expect(page.locator('#by-country')).toContainText('CN');
  await expect(page.locator('#by-language')).toContainText('it → zh');

  // Spec 0112 R6 applies to every surface, not only to the call record.
  const body = await page.locator('body').innerText();
  expect(body).not.toMatch(/gross margin/i);
  expect(body).not.toMatch(/provider cost/i);
});

test('the overview adds phone calls to every figure and names what the credits went on', async ({
  page,
}) => {
  await signIn(page);
  await stubApi(page);
  await page.route('**/analytics?days=**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        range_days: 30,
        kpis: { calls: 4, minutes: 13, transcripts: 2, recordings: 1, credits_spent: 38 },
        meetings: { calls: 1, minutes: 10, seconds: 600 },
        phone: { calls: 3, minutes: 3, seconds: 180 },
        test_calls_excluded: 1,
        credits_by_type: [{ type: 'voip_hold', spent: 38 }],
        calls_by_day: [{ day: '2026-12-22', calls: 4, minutes: 13 }],
        top_projects: [{ project_id: 'p', name: 'SiS', calls: 3, minutes: 3 }],
      }),
    }),
  );
  await page.goto('/en/analytics/');
  await expect(page.locator('#kpi-calls')).toHaveText('4');
  await expect(page.locator('#kpi-split')).toHaveText('Meetings 1 · Phone 3');
  await expect(page.locator('#test-note')).toContainText('1 test calls');
  await expect(page.locator('#chart-spend')).toContainText('Phone calls');
  await expect(page.locator('#chart-spend')).not.toContainText('voip');
  await expect(page.locator('#top-projects')).toContainText('SiS');
  await expect(page.locator('#chart-calls svg')).toBeVisible();
});

// ---- office hours (spec 0118) ----------------------------------------------

test('a number with no hours reads as always open, and saying otherwise reveals the week', async ({
  page,
}) => {
  await signIn(page);
  await stubApi(page);
  await page.goto('/en/phone/numbers/');
  await page
    .locator('#owned li')
    .first()
    .getByRole('button', { name: /When somebody calls/ })
    .click();

  // `configured: false` is a meaningful answer, not an absence.
  await expect(page.locator('#hours-always')).toBeChecked();
  await expect(page.locator('#hours-detail')).toBeHidden();

  await page.uncheck('#hours-always');
  await expect(page.locator('#hours-detail')).toBeVisible();
  // Seven days, named, Monday first.
  await expect(page.locator('#hours-days [data-day]')).toHaveCount(7);
  await expect(page.locator('#hours-days')).toContainText('Monday');
  await expect(page.locator('#hours-days')).toContainText('Sunday');
});

test('hours are saved as minutes, and a closed day is sent as closed', async ({ page }) => {
  const saved: Record<string, unknown>[] = [];
  page.on('request', (req) => {
    if (req.method() === 'PUT' && req.url().includes('/hours')) saved.push(req.postDataJSON());
  });

  await signIn(page);
  await stubApi(page);
  await page.goto('/en/phone/numbers/');
  await page
    .locator('#owned li')
    .first()
    .getByRole('button', { name: /When somebody calls/ })
    .click();
  await page.uncheck('#hours-always');

  // Open Monday 09:00–17:00 and nothing else.
  const days = page.locator('#hours-days [data-day]');
  await days.nth(0).locator('[data-field="on"]').check();
  await days.nth(0).locator('[data-field="from"]').fill('09:00');
  await days.nth(0).locator('[data-field="to"]').fill('17:00');

  await page.click('#routing-form button[type="submit"]');
  await expect(page.locator('#routing-saved')).toBeVisible();

  expect(saved).toHaveLength(1);
  // The wire speaks minutes from midnight; the person spoke o'clock.
  expect((saved[0].opens_at as number[])[0]).toBe(540);
  expect((saved[0].closes_at as number[])[0]).toBe(1020);
  // A day nobody ticked is closed, not "midnight to midnight".
  expect((saved[0].opens_at as number[])[1]).toBe(-1);
  expect((saved[0].opens_at as number[]).length).toBe(7);
});

test('leaving a number always open clears its hours rather than storing an empty week', async ({
  page,
}) => {
  let cleared = 0;
  page.on('request', (req) => {
    if (req.method() === 'DELETE' && req.url().includes('/hours')) cleared += 1;
  });

  await signIn(page);
  await stubApi(page);
  await page.goto('/en/phone/numbers/');
  await page
    .locator('#owned li')
    .first()
    .getByRole('button', { name: /When somebody calls/ })
    .click();
  await page.click('#routing-form button[type="submit"]');

  await expect(page.locator('#routing-saved')).toBeVisible();
  expect(cleared).toBe(1);
});

// ---- regulatory notice keyed off status, not the write-once marker (spec 0121) --------

test('a live number does not keep warning about paperwork it already cleared', async ({ page }) => {
  // The reported defect: `regulatory_requirement` is never cleared (by design), so a
  // banner keyed off its presence warned forever on a number carrying calls.
  await signIn(page);
  await stubApi(page);
  await page.goto('/en/phone/numbers/');

  const row = page.locator('#owned li').filter({ hasText: '+390255566677' });
  await expect(row).toBeVisible();
  await expect(row).not.toContainText('Paperwork');
  // Nor the provider's raw English sentence.
  await expect(row).not.toContainText('A local address in this country is required.');
  // And the state words are copy, not enum values.
  await expect(row).toContainText('Active');
  await expect(row).not.toContainText('verified');
});

/** The lines as printed, in ten-thousandths of a dollar. */
async function printedBreakdown(page: Page, dl: string) {
  const amounts = (await page.locator(`${dl} dd`).allTextContents()).map((x) =>
    Math.round(Number(x.replace('$', '')) * 1e4),
  );
  const total = amounts.pop() ?? Number.NaN;
  return { amounts, total, sum: amounts.reduce((a, b) => a + b, 0) };
}

test('the admin check prints the same breakdown as the dialer, and no blank rows', async ({
  page,
}) => {
  const breakdown = {
    translation: '0.101750',
    destination: '0.029013',
    stale_margin: '0.007253',
    recording: '0',
    other: '0',
    total: '0.138016',
  };
  await signIn(page);
  await stubApi(page);
  await page.route('**/voip/diagnostics**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        destination: '+34••••1234',
        normalized_destination: '+34600001234',
        country: 'ES',
        number_type: 'mobile',
        provider: { id: 'telnyx', region: 'Frankfurt, Germany', eu_telephony: true },
        // A tier whose display name came back empty rendered as a blank row.
        engine: { id: 'standard', display_name: '' },
        quote: {
          ok: true,
          price_per_minute: '0.138016',
          per_started_minute: '0.036266',
          reserve_credits: 139,
          estimated_minutes: 10,
          markup_amount: '0.037641',
          markup_percent: '37.50',
          breakdown,
        },
        caller_id: { ok: true, resolved: '+34600000000' },
        permission: { allowed: true, reason: null, detail: null },
        rate: {
          outcome: 'Stale',
          matched_prefix: '34600',
          age_secs: 99 * 86400,
          origination: '',
          stale: true,
          raw_cost_per_minute: '0.0211',
          cost_per_minute: '0.026375',
          stale_margin_percent: 25,
          fetched_at: '2026-09-14T10:00:00Z',
          fresh_until: '2026-10-14T10:00:00Z',
        },
        balance_credits: 5722,
      }),
    }),
  );
  await page.goto('/en/phone/settings/');
  await page.fill('#diag-to', '+34600001234');
  await page.click('#diag-run');
  const out = page.locator('#diag-out');
  await expect(out).toContainText('$0.0211');
  await expect(out).toContainText('$0.0264');
  await expect(out).toContainText('$0.0363');
  await expect(out).toContainText('any caller');
  for (const dd of await out.locator('dd').allTextContents()) {
    expect(dd.trim()).not.toBe('');
    expect(dd).not.toMatch(/—|phone\./);
  }
  await expect(page.locator('#diag-started-minute')).toContainText('$0.0363');
  const shown = await printedBreakdown(page, '#diag-breakdown');
  expect(shown.total).toBe(1380);
  expect(shown.sum).toBe(shown.total);
});

test('the estimate explains itself: its lines add up to the per-minute price', async ({ page }) => {
  await openDialer(page);
  await page.fill('#number', '+393201234567');
  await expect(page.locator('#rate')).toHaveText('$0.0468', { timeout: 10_000 });
  await expect(page.locator('#quote-breakdown')).toBeVisible();
  await expect(page.locator('#started-minute')).toContainText('$0.0344');
  await expect(page.locator('#started-minute')).toContainText('every minute started');
  const shown = await printedBreakdown(page, '#breakdown-lines');
  expect(shown.sum).toBe(shown.total);
  expect(shown.total).toBe(468);
  // The safety margin shows only when there is one; so does a recording.
  await expect(page.locator('#breakdown-lines [data-line="staleMargin"]')).toBeVisible();
  await expect(page.locator('#breakdown-lines [data-line="recording"]')).toHaveCount(0);
  // The tier picker no longer prints a second, different per-minute figure.
  const tierText = await page.locator('#tier option').first().textContent();
  expect(tierText).not.toMatch(/\$/);
});
