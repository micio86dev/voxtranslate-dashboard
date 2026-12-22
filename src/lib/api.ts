/**
 * Typed client for the VoxTranslate `/api/business/...` backend. Mirrors the
 * consumer app's fetch-wrapper style: build the URL from API_BASE, attach the
 * bearer token, parse JSON, and surface the HTTP status so callers can react to
 * 401/402/403/404.
 */
import { API_BASE, authHeaders } from './auth';

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
  try {
    const headers: Record<string, string> = { ...authHeaders() };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    let data: T | null = null;
    if (res.status !== 204) {
      data = (await res.json().catch(() => null)) as T | null;
    }
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

// --- Types -------------------------------------------------------------------

export interface OrgSummary {
  id: string;
  name: string;
  slug: string;
  plan: string;
  /** 'none' | 'active' | 'past_due' | 'canceled', exactly as stored. */
  subscription_status: string;
  /**
   * Whether the subscription is live RIGHT NOW — the stored status AND an
   * unexpired period, the same rule the server gates on. Gate on THIS, not on
   * `subscription_status`: a gifted subscription lapses by date with no Stripe
   * webhook to change its status, so the row still says 'active' long after the
   * period ended and the two disagree.
   */
  subscription_active: boolean;
  /** End of the paid period — when it lapsed, or when it renews. */
  current_period_end: string | null;
  /**
   * Whether Stripe knows this org. The Billing Portal exists only for a customer
   * and 409s without one, so this — not the subscription status — decides
   * between "manage your subscription" and "start one".
   */
  has_stripe_customer: boolean;
  credits_balance: number;
  role: string;
}

export interface OrgSettings {
  retention_days?: number;
  compliance_mode?: boolean;
  allowed_domains?: string[];
  recording_notify_participants?: boolean;
}

export interface OrgDetail extends Omit<OrgSummary, 'role'> {
  settings: OrgSettings;
  role: string;
}

export interface Member {
  user_id: string;
  role: string;
  name: string;
  email: string;
  avatar_url: string | null;
  joined_at: string;
}

export interface Invite {
  id: string;
  email: string;
  role: string;
  token: string;
  expires_at: string;
  join_url: string;
  email_sent: boolean;
}

export interface InviteInfo {
  org_name: string;
  email: string;
  role: string;
  expires_at: string;
}

export interface Project {
  id: string;
  name: string;
  description: string | null;
  default_languages: string[];
  archived_at: string | null;
  created_at: string;
}

// --- Organizations -----------------------------------------------------------

export const listOrgs = () => request<OrgSummary[]>('GET', '/api/business/organizations');

export const createOrg = (body: { name: string; slug: string; plan?: string }) =>
  request<OrgSummary>('POST', '/api/business/organizations', body);

export const getOrg = (orgId: string) =>
  request<OrgDetail>('GET', `/api/business/organizations/${orgId}`);

export const patchOrg = (orgId: string, body: { name?: string; settings?: OrgSettings }) =>
  request<OrgDetail>('PATCH', `/api/business/organizations/${orgId}`, body);

// --- Members & invites -------------------------------------------------------

export const listMembers = (orgId: string) =>
  request<Member[]>('GET', `/api/business/organizations/${orgId}/members`);

export const createInvite = (orgId: string, body: { email: string; role?: string }) =>
  request<Invite>('POST', `/api/business/organizations/${orgId}/invites`, body);

export const getInvite = (token: string) =>
  request<InviteInfo>('GET', `/api/business/invites/${encodeURIComponent(token)}`);

export const acceptInvite = (token: string) =>
  request<{ org_id: string; role: string }>(
    'POST',
    `/api/business/invites/${encodeURIComponent(token)}/accept`,
  );

export const removeMember = (orgId: string, userId: string) =>
  request<null>('DELETE', `/api/business/organizations/${orgId}/members/${userId}`);

export const changeMemberRole = (orgId: string, userId: string, role: string) =>
  request<{ user_id: string; role: string }>(
    'PATCH',
    `/api/business/organizations/${orgId}/members/${userId}`,
    { role },
  );

// --- Projects ----------------------------------------------------------------

export const listProjects = (orgId: string) =>
  request<Project[]>('GET', `/api/business/organizations/${orgId}/projects`);

export const createProject = (
  orgId: string,
  body: { name: string; description?: string; default_languages?: string[] },
) => request<Project>('POST', `/api/business/organizations/${orgId}/projects`, body);

export const getProject = (orgId: string, projectId: string) =>
  request<Project>('GET', `/api/business/organizations/${orgId}/projects/${projectId}`);

export const patchProject = (
  orgId: string,
  projectId: string,
  body: { name?: string; description?: string; default_languages?: string[] },
) => request<Project>('PATCH', `/api/business/organizations/${orgId}/projects/${projectId}`, body);

export const deleteProject = (orgId: string, projectId: string) =>
  request<null>('DELETE', `/api/business/organizations/${orgId}/projects/${projectId}`);

// --- Project voice messages --------------------------------------------------

export interface ProjectVoiceMessage {
  id: string;
  session_id: string;
  transcript_id: string | null;
  created_by_name: string;
  file_name: string;
  content_type: string;
  size_bytes: number;
  duration_seconds: number | null;
  source_language: string;
  word_count: number | null;
  translated: boolean;
  created_at: string;
}

export interface VoiceMessageCreated {
  id: string;
  translated: boolean;
  /** 'credits' (org out of credits, saved untranslated) | 'error' (Groq failed). */
  translate_blocked: string | null;
}

export const listVoiceMessages = (orgId: string, projectId: string) =>
  request<{ voice_messages: ProjectVoiceMessage[] }>(
    'GET',
    `/api/business/organizations/${orgId}/projects/${projectId}/voice-messages`,
  );

export const voiceMessageAudioUrl = (orgId: string, projectId: string, voiceMessageId: string) =>
  request<{ url: string }>(
    'GET',
    `/api/business/organizations/${orgId}/projects/${projectId}/voice-messages/${voiceMessageId}/audio-url`,
  );

/** Upload a recorded voice note to a project (multipart — the JSON `request`
 *  helper can't carry a file). The server transcribes + translates + persists it
 *  into the project's insights data. */
export async function uploadVoiceMessage(
  orgId: string,
  projectId: string,
  file: File,
  durationSeconds: number | null,
): Promise<ApiResult<VoiceMessageCreated>> {
  try {
    const form = new FormData();
    form.append('file', file, file.name);
    if (durationSeconds != null)
      form.append('duration_seconds', String(Math.round(durationSeconds)));
    // No Content-Type header — the browser sets the multipart boundary itself.
    const res = await fetch(
      `${API_BASE}/api/business/organizations/${orgId}/projects/${projectId}/voice-messages`,
      { method: 'POST', headers: { ...authHeaders() }, body: form },
    );
    const data =
      res.status !== 204
        ? ((await res.json().catch(() => null)) as VoiceMessageCreated | null)
        : null;
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

// --- Call history ------------------------------------------------------------

export interface RoomRow {
  id: string;
  room: string;
  started_at: string;
  ended_at: string | null;
  project_id: string | null;
  project_name: string | null;
  transcript_status: string;
  has_recording: boolean;
}

export interface HistoryPage {
  rooms: RoomRow[];
  page: number;
  limit: number;
}

export interface HistoryQuery {
  project_id?: string;
  page?: number;
  limit?: number;
  from?: string;
  to?: string;
  /** Comma-separated participant user-ids (OR filter). */
  member_ids?: string;
}

export const listOrgRooms = (orgId: string, q: HistoryQuery = {}) => {
  const params = new URLSearchParams();
  if (q.project_id) params.set('project_id', q.project_id);
  if (q.page) params.set('page', String(q.page));
  if (q.limit) params.set('limit', String(q.limit));
  if (q.from) params.set('from', q.from);
  if (q.to) params.set('to', q.to);
  if (q.member_ids) params.set('member_ids', q.member_ids);
  const qs = params.toString();
  return request<HistoryPage>(
    'GET',
    `/api/business/organizations/${orgId}/rooms${qs ? `?${qs}` : ''}`,
  );
};

// --- Webinar history ---------------------------------------------------------

export interface WebinarRow {
  id: string;
  code: string;
  title: string;
  /** 'scheduled' | 'live' | 'ended' | 'archived' (server-defined status). */
  status: string;
  tier: string;
  project_id: string | null;
  project_name: string | null;
  scheduled_start: string | null;
  actual_start: string | null;
  actual_end: string | null;
  duration_seconds: number | null;
  peak_viewers: number | null;
  cost_credits: number | null;
  has_report: boolean;
}

export interface WebinarsPage {
  webinars: WebinarRow[];
  page: number;
  limit: number;
}

export interface WebinarsQuery {
  project_id?: string;
  page?: number;
  limit?: number;
  from?: string;
  to?: string;
  status?: string;
  include_archived?: boolean;
}

export const listOrgWebinars = (orgId: string, q: WebinarsQuery = {}) => {
  const params = new URLSearchParams();
  if (q.project_id) params.set('project_id', q.project_id);
  if (q.page) params.set('page', String(q.page));
  if (q.limit) params.set('limit', String(q.limit));
  if (q.from) params.set('from', q.from);
  if (q.to) params.set('to', q.to);
  if (q.status) params.set('status', q.status);
  if (q.include_archived) params.set('include_archived', 'true');
  const qs = params.toString();
  return request<WebinarsPage>(
    'GET',
    `/api/business/organizations/${orgId}/webinars${qs ? `?${qs}` : ''}`,
  );
};

export interface WebinarInfo {
  id: string;
  code: string;
  title: string;
  description: string | null;
  status: string;
  tier: string;
  source_language: string | null;
  project_id: string | null;
  project_name: string | null;
  host_user_id: string | null;
  scheduled_start: string | null;
  scheduled_end: string | null;
  actual_start: string | null;
  actual_end: string | null;
  archived_at: string | null;
  created_at: string;
}

export interface WebinarSession {
  actual_start: string | null;
  actual_end: string | null;
  scheduled_start: string | null;
  scheduled_end: string | null;
  duration_seconds: number | null;
  host_online_seconds: number | null;
  peak_viewers: number | null;
  translated_language_count: number | null;
  cost_credits: number | null;
}

export interface WebinarParticipant {
  name: string;
  language_code: string | null;
  total_watch_seconds: number | null;
  joined_at: string | null;
  last_seen: string | null;
  approx_country: string | null;
}

export interface WebinarEmailStatus {
  status: string;
  count: number;
}

export interface WebinarDetail {
  webinar: WebinarInfo;
  /** null until the webinar is finalized (no session row yet). */
  session: WebinarSession | null;
  participants: WebinarParticipant[];
  report: { available: boolean; languages: string[] };
  emails: { total: number; by_status: WebinarEmailStatus[] };
}

export const getWebinarDetail = (orgId: string, webinarId: string) =>
  request<WebinarDetail>('GET', `/api/business/organizations/${orgId}/webinars/${webinarId}`);

// --- Transcripts -------------------------------------------------------------

export interface Segment {
  speaker_id: string;
  speaker_name: string;
  text: string;
  start_ms: number;
  end_ms: number;
  /** Live transcripts: the words as spoken, present only when `text` is a translation. */
  original_text?: string;
  original_lang?: string;
}

export interface TranscriptDoc {
  status: string;
  /** Why there is none, for a phone call: `no_speech_captured`, `not_requested`… */
  reason?: string | null;
  /** Phone calls: the state of each half of the AI analysis. */
  ai_tasks?: import('../scripts/phone-capture').AiTasks;
  /** 'recording' = diarized from the cloud recording; 'live' = reconstructed from
   *  the realtime transcript captured during the call (no recording was made). */
  source?: 'recording' | 'live';
  source_language?: string;
  /** Live transcripts only: the language each segment's `text` was resolved into. */
  reading_language?: string;
  segments: Segment[];
  duration_seconds?: number | null;
  word_count?: number | null;
  translated_languages?: string[];
}

export interface TranslateResult {
  language: string;
  text: string;
  cached: boolean;
  credits_deducted: number;
}

// `lang` is the language the reader wants the call in. A call transcript is
// multilingual, so the server resolves each line to this language — the speaker's own
// words where they already spoke it, their translation where they did not. Omitting it
// falls back to the language the reader themselves used in that call.
export const getTranscript = (sessionId: string, lang?: string) =>
  request<TranscriptDoc>(
    'GET',
    `/api/business/rooms/${sessionId}/transcript${lang ? `?lang=${encodeURIComponent(lang)}` : ''}`,
  );

export const translateTranscript = (sessionId: string, target_language: string) =>
  request<TranslateResult>('POST', `/api/business/rooms/${sessionId}/transcript/translate`, {
    target_language,
  });

export const recordingUrl = (sessionId: string) =>
  request<{ url: string; expires_in: number }>(
    'GET',
    `/api/business/rooms/${sessionId}/recording/url`,
  );

// --- AI report + sentiment (session-scoped, hotfix 0.16.1) -------------------

/** A stored AI report, as `GET /api/sessions/{id}/report` returns it (server/src/api.rs,
 *  `report_json`). `null` means "no report generated yet" — a normal state this endpoint
 *  itself returns as 200 + null, never a 404. */
export interface SessionReport {
  id: string;
  format: string;
  lang: string;
  guidelines: string | null;
  markdown: string;
  model: string;
  cost: number;
  created_at: string;
}

export const getSessionReport = (sessionId: string) =>
  request<SessionReport | null>('GET', `/api/sessions/${sessionId}/report`);

/** One speaker's sentiment for the whole call. `score`/`mood` are `null` for a speaker
 *  the model never scored (e.g. they never spoke) — not the same as a neutral score. */
export interface SentimentSpeaker {
  name: string;
  talk_pct: number;
  score: number | null;
  mood: string | null;
}

export interface SentimentTimelinePoint {
  t: number;
  score: number;
}

export interface SentimentKeyMoment {
  t: number;
  label: string;
  score: number;
}

/** Text-only sentiment analysis over the transcript (`server/src/ai/sentiment.rs`). Never
 *  reads audio — the score is derived entirely from what was said. */
export interface SentimentResult {
  overall: { score: number; mood: string };
  timeline: SentimentTimelinePoint[];
  speakers: SentimentSpeaker[];
  key_moments: SentimentKeyMoment[];
  window_secs: number;
}

/** A stored sentiment analysis, as `GET /api/sessions/{id}/sentiment` returns it
 *  (server/src/api.rs, `sentiment_json`). `null` means "not analyzed yet", returned as
 *  200 + null like the report endpoint above. */
export interface SessionSentiment {
  id: string;
  result: SentimentResult;
  model: string;
  cost: number;
  created_at: string;
  cached: boolean;
}

export const getSessionSentiment = (sessionId: string) =>
  request<SessionSentiment | null>('GET', `/api/sessions/${sessionId}/sentiment`);

/** Fetch the transcript export (auth header needed) and trigger a download. */
export async function downloadTranscript(
  sessionId: string,
  format: 'txt' | 'pdf',
  language?: string,
): Promise<boolean> {
  const params = new URLSearchParams({ format });
  if (language) params.set('language', language);
  try {
    const res = await fetch(
      `${API_BASE}/api/business/rooms/${sessionId}/transcript/export?${params}`,
      { headers: authHeaders() },
    );
    if (!res.ok) return false;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `transcript-${sessionId}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
    return true;
  } catch {
    return false;
  }
}

// --- Semantic transcript search ----------------------------------------------

export interface SearchResult {
  session_id: string;
  project_id: string | null;
  project_name: string | null;
  room: string;
  started_at: string;
  /** Matched transcript chunk, shown as the result snippet. */
  snippet: string;
  speaker_name: string | null;
  start_ms: number | null;
  /** Cosine similarity (0–1); higher is closer. */
  score: number;
  /** Live Connect hits only (absent for every other kind): the conversation to open. */
  live_session_id?: string;
  /** Live Connect hits only: the `call_sessions.kind` of the hit, `live_connect`. */
  session_kind?: string | null;
}

/** Kinds of session a search can be narrowed to (the server rejects anything else with 400). */
export type SearchKind = 'call' | 'voice_message' | 'phone' | 'live_connect';

export interface SearchQuery {
  q: string;
  /** Narrow to one project; omit to search every project the caller may see. */
  project_id?: string;
  limit?: number;
  /** Narrow to one kind of session; omit for every kind (the behaviour before Live Connect). */
  kind?: SearchKind;
  /** Language of the conversation. */
  lang?: string;
  /** RFC 3339 instants bounding when the session started. */
  from?: string;
  to?: string;
  /** One session: a call-session id or a Live Connect session id. */
  session_id?: string;
}

/**
 * Semantic search over the org's diarized transcripts, scoped server-side to the
 * caller's role (members: own/participated projects; admins: all). 503 when the
 * backend has no embeddings provider configured.
 */
export const searchTranscripts = (orgId: string, q: SearchQuery) => {
  const params = new URLSearchParams();
  params.set('q', q.q);
  if (q.project_id) params.set('project_id', q.project_id);
  if (q.limit) params.set('limit', String(q.limit));
  if (q.kind) params.set('kind', q.kind);
  if (q.lang) params.set('lang', q.lang);
  if (q.from) params.set('from', q.from);
  if (q.to) params.set('to', q.to);
  if (q.session_id) params.set('session_id', q.session_id);
  return request<{ results: SearchResult[] }>(
    'GET',
    `/api/business/organizations/${orgId}/search?${params.toString()}`,
  );
};

// --- Org billing -------------------------------------------------------------

export interface LedgerTxn {
  id: string;
  /** The phone call this row belongs to, when it belongs to one. */
  call_id?: string | null;
  amount: number;
  type: string;
  description: string | null;
  created_at: string;
}

export interface CreditsView {
  balance: number;
  transactions: LedgerTxn[];
  /** Pass back as `before` for the next page; null on the last one. */
  next_cursor?: string | null;
}

export const getCredits = (orgId: string, before?: string | null) =>
  request<CreditsView>(
    'GET',
    `/api/business/organizations/${orgId}/credits${before ? `?before=${encodeURIComponent(before)}` : ''}`,
  );

/** The whole ledger as CSV, or null when the export was refused or failed. */
export async function exportCreditsCsv(orgId: string): Promise<Blob | null> {
  try {
    const res = await fetch(`${API_BASE}/api/business/organizations/${orgId}/credits/export`, {
      headers: { ...authHeaders() },
    });
    return res.ok ? await res.blob() : null;
  } catch {
    return null;
  }
}

export const purchaseCredits = (orgId: string, credits_amount: number) =>
  request<{ url: string }>('POST', `/api/business/organizations/${orgId}/credits/purchase`, {
    credits_amount,
  });

/** One row of the public plan catalogue (`GET /api/business/plans`). */
export interface OrgPlanOffer {
  plan: 'business' | 'enterprise';
  interval: 'month' | 'year';
  unit_amount: number;
  currency: string;
  active: boolean;
  /**
   * Credits each paid invoice grants, from `ORG_CREDITS_*` on the server. Read
   * it, never restate it: a copy here would be one more number to drift, which
   * is exactly how the marketing site once advertised prices in the wrong
   * currency for two months.
   */
  credits: number;
}

/** The plan catalogue. Public — no org, no auth. */
export const getPlans = () => request<{ plans: OrgPlanOffer[] }>('GET', '/api/business/plans');

export const subscribe = (orgId: string, plan: string, interval: string) =>
  request<{ url: string }>('POST', `/api/business/organizations/${orgId}/subscription`, {
    plan,
    interval,
  });

/**
 * Subscription detail for the billing box. Always carries the DB-known fields;
 * the live-Stripe overlay fields (start date, amount, card …) are present only
 * when the org has a real subscription, and may be null on a Stripe hiccup.
 */
export interface SubscriptionDetail {
  /** Coarse status: 'none' | 'active' | 'past_due' | 'canceled'. */
  status: string;
  plan: string;
  /** 'month' | 'year' | null. */
  interval: string | null;
  /** ISO-8601, end of the current paid period (renewal/expiry). */
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  // --- live Stripe overlay (present when subscribed) ---
  /** Raw Stripe status, e.g. 'active' | 'trialing' | 'past_due' | 'canceled'. */
  stripe_status?: string | null;
  start_date?: string | null;
  current_period_start?: string | null;
  cancel_at?: string | null;
  canceled_at?: string | null;
  /** Amount per interval, in the currency's minor unit (cents). */
  amount?: number | null;
  currency?: string | null;
  card_brand?: string | null;
  card_last4?: string | null;
  card_exp_month?: number | null;
  card_exp_year?: number | null;
}

export const getSubscription = (orgId: string) =>
  request<SubscriptionDetail>('GET', `/api/business/organizations/${orgId}/subscription`);

export const billingPortal = (orgId: string) =>
  request<{ url: string }>('POST', `/api/business/organizations/${orgId}/subscription/portal`);

// --- Invoices (spec 0109) ----------------------------------------------------

/** One billing document. Amounts are integer minor units (cents). */
export interface Invoice {
  id: string;
  /** Issuer's invoice number; null only for a document not yet numbered. */
  number: string | null;
  /** ISO-8601 issue date — what the monthly grouping is keyed on. */
  issued_at: string;
  period_start: string | null;
  period_end: string | null;
  subtotal_cents: number;
  tax_cents: number;
  total_cents: number;
  currency: string;
  /** Issuer status, e.g. 'paid' | 'open' | 'void' | 'uncollectible'. */
  status: string;
  hosted_invoice_url: string | null;
}

/** Invoices for one calendar month (`YYYY-MM`, UTC), newest month first. */
export interface InvoiceMonth {
  month: string;
  invoices: Invoice[];
}

export const getOrgInvoices = (orgId: string) =>
  request<{ months: InvoiceMonth[] }>('GET', `/api/business/organizations/${orgId}/invoices`);

/**
 * Resolve an invoice's download URL. The server re-fetches it from the issuer on
 * every call because those links expire — so never cache the result, just open
 * it straight away.
 */
export const getOrgInvoicePdf = (orgId: string, invoiceId: string) =>
  request<{ url: string }>('GET', `/api/business/organizations/${orgId}/invoices/${invoiceId}/pdf`);

// --- Teams -------------------------------------------------------------------

export interface Team {
  id: string;
  name: string;
  member_count: number;
  created_at: string;
}

export interface TeamMember {
  user_id: string;
  name: string;
  email: string;
  avatar_url: string | null;
  joined_at: string;
  /** 'lead' | 'member' — leads can run the insights assistant for this team. */
  role: string;
}

export const listTeams = (orgId: string) =>
  request<Team[]>('GET', `/api/business/organizations/${orgId}/teams`);

export const createTeam = (orgId: string, name: string) =>
  request<Team>('POST', `/api/business/organizations/${orgId}/teams`, { name });

export const renameTeam = (orgId: string, teamId: string, name: string) =>
  request<Team>('PATCH', `/api/business/organizations/${orgId}/teams/${teamId}`, { name });

export const deleteTeam = (orgId: string, teamId: string) =>
  request<null>('DELETE', `/api/business/organizations/${orgId}/teams/${teamId}`);

export const listTeamMembers = (orgId: string, teamId: string) =>
  request<TeamMember[]>('GET', `/api/business/organizations/${orgId}/teams/${teamId}/members`);

export const addTeamMember = (orgId: string, teamId: string, user_id: string) =>
  request<null>('POST', `/api/business/organizations/${orgId}/teams/${teamId}/members`, {
    user_id,
  });

export const removeTeamMember = (orgId: string, teamId: string, userId: string) =>
  request<null>('DELETE', `/api/business/organizations/${orgId}/teams/${teamId}/members/${userId}`);

export const setTeamMemberRole = (orgId: string, teamId: string, userId: string, role: string) =>
  request<{ user_id: string; role: string }>(
    'PATCH',
    `/api/business/organizations/${orgId}/teams/${teamId}/members/${userId}`,
    { role },
  );

// --- Insights assistant (team-lead / owner) ----------------------------------

export interface InsightSource {
  session_id: string;
  room: string;
  project_name: string | null;
  speaker_name: string | null;
  snippet: string;
}

export interface InsightResult {
  answer_markdown: string;
  sources: InsightSource[];
  model: string;
}

export interface InsightBody {
  mode: 'qa' | 'project_report' | 'member_report';
  question?: string;
  project_id?: string;
  member_id?: string;
}

/**
 * Generate an insight (Q&A or structured report) over the caller's team scope.
 * 403 if the caller leads no team and isn't the owner; 503 if embeddings aren't
 * configured.
 */
export const generateInsight = (orgId: string, body: InsightBody) =>
  request<InsightResult>('POST', `/api/business/organizations/${orgId}/insights`, body);

// --- Analytics ---------------------------------------------------------------

export interface AnalyticsKpis {
  calls: number;
  minutes: number;
  transcripts: number;
  recordings: number;
  credits_spent: number;
}

export interface AnalyticsDay {
  day: string;
  calls: number;
  minutes: number;
}

export interface AnalyticsTypeSpend {
  type: string;
  spent: number;
}

export interface AnalyticsProject {
  project_id: string;
  name: string;
  calls: number;
  minutes: number;
}

/** Webinar KPI block within the org analytics summary. */
export interface AnalyticsWebinars {
  webinars_hosted: number;
  peak_viewers_max: number;
  total_broadcast_hours: number;
  total_watch_hours: number;
  webinar_spend: number;
}

export interface AnalyticsSummary {
  range_days: number;
  kpis: AnalyticsKpis;
  credits_by_type: AnalyticsTypeSpend[];
  calls_by_day: AnalyticsDay[];
  /** The phone half of `kpis.calls`. */
  phone?: { calls: number; minutes: number; seconds: number };
  /** The other half of `kpis.calls`. Absent on a server that counted meetings only. */
  meetings?: { calls: number; minutes: number; seconds: number };
  /** Calls an admin set aside as tests: not in any figure here, still on the bill. */
  test_calls_excluded?: number;
  top_projects: AnalyticsProject[];
  /** Webinar KPIs (webinar-analytics epic). May be absent on older servers. */
  webinars?: AnalyticsWebinars;
}

export const getAnalytics = (orgId: string, days = 30) =>
  request<AnalyticsSummary>('GET', `/api/business/organizations/${orgId}/analytics?days=${days}`);

export interface MemberAnalytics {
  range_days: number;
  user: { id: string; name: string; email: string };
  calls: number;
  minutes_in_calls: number;
  credits_spent: number;
  credits_by_type: AnalyticsTypeSpend[];
  collaborators: { name: string; calls: number }[];
}

export const getMemberAnalytics = (orgId: string, userId: string, days = 30) =>
  request<MemberAnalytics>(
    'GET',
    `/api/business/organizations/${orgId}/members/${userId}/analytics?days=${days}`,
  );

// --- Scheduled meetings (Google Calendar) ------------------------------------

export interface ScheduledMeeting {
  id: string;
  org_id: string | null;
  project_id: string | null;
  title: string;
  description: string | null;
  scheduled_at: string;
  end_at: string;
  timezone: string;
  room_code: string;
  join_url: string;
  status: string;
  reminder_minutes_before: number;
  /** RRULE string for a recurring series, or null for a one-off meeting. */
  recurrence: string | null;
  created_at: string;
}

export interface MeetingRecurrence {
  /** 'DAILY' | 'WEEKLY' | 'MONTHLY'. */
  freq: string;
  interval?: number;
  /** Number of occurrences (mutually exclusive with `until`). */
  count?: number;
  /** ISO end date. */
  until?: string;
}

export interface MeetingInvitee {
  user_id: string | null;
  email: string;
  role: string;
  rsvp_status: string;
}

export interface MeetingDetail extends ScheduledMeeting {
  invitees: MeetingInvitee[];
}

export interface MeetingCreate {
  title: string;
  description?: string;
  /** ISO-8601 start. */
  scheduled_at: string;
  end_at?: string;
  duration_minutes?: number;
  timezone?: string;
  project_id?: string;
  reminder_minutes_before?: number;
  /** Org members invited (by user id) — resolved to their account email. */
  invitee_user_ids?: string[];
  /** External invitees by email. */
  invitee_emails?: string[];
  /** Optional recurrence; omit for a one-off meeting. */
  recurrence?: MeetingRecurrence;
}

export interface MeetingsQuery {
  from?: string;
  to?: string;
}

export const listMeetings = (orgId: string, q: MeetingsQuery = {}) => {
  const params = new URLSearchParams();
  if (q.from) params.set('from', q.from);
  if (q.to) params.set('to', q.to);
  const qs = params.toString();
  return request<ScheduledMeeting[]>(
    'GET',
    `/api/business/organizations/${orgId}/meetings${qs ? `?${qs}` : ''}`,
  );
};

export const createMeeting = (orgId: string, body: MeetingCreate) =>
  request<MeetingDetail>('POST', `/api/business/organizations/${orgId}/meetings`, body);

export const getMeeting = (orgId: string, meetingId: string) =>
  request<MeetingDetail>('GET', `/api/business/organizations/${orgId}/meetings/${meetingId}`);

export const updateMeeting = (orgId: string, meetingId: string, body: MeetingCreate) =>
  request<MeetingDetail>(
    'PATCH',
    `/api/business/organizations/${orgId}/meetings/${meetingId}`,
    body,
  );

export const cancelMeeting = (orgId: string, meetingId: string) =>
  request<null>('POST', `/api/business/organizations/${orgId}/meetings/${meetingId}/cancel`);

// --- Activity / audit log ----------------------------------------------------

export interface AuditEntry {
  id: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_email: string | null;
  action: string;
  resource_type: string;
  resource_id: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface AuditQuery {
  action?: string;
  from?: string;
  to?: string;
  q?: string;
  page?: number;
  limit?: number;
}

export const listAudit = (orgId: string, query: AuditQuery = {}) => {
  const params = new URLSearchParams();
  if (query.action) params.set('action', query.action);
  if (query.from) params.set('from', query.from);
  if (query.to) params.set('to', query.to);
  if (query.q) params.set('q', query.q);
  if (query.page) params.set('page', String(query.page));
  if (query.limit) params.set('limit', String(query.limit));
  const qs = params.toString();
  return request<{ entries: AuditEntry[]; page: number; limit: number }>(
    'GET',
    `/api/business/organizations/${orgId}/audit${qs ? `?${qs}` : ''}`,
  );
};

// --- Notifications -----------------------------------------------------------

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  read_at: string | null;
  created_at: string;
}

export interface NotificationsPage {
  notifications: NotificationItem[];
  unread: number;
}

export interface NotifPref {
  type: string;
  channel: string;
  enabled: boolean;
}

export interface NotifPreferences {
  preferences: NotifPref[];
  quiet_hours_start: number | null;
  quiet_hours_end: number | null;
  timezone: string;
}

export const getVapidKey = () => request<{ key: string }>('GET', '/api/push/vapid-public-key');

export const subscribePush = (body: {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  user_agent?: string;
}) => request<null>('POST', '/api/push/subscribe', body);

export const unsubscribePush = (endpoint: string) =>
  request<null>('DELETE', '/api/push/subscribe', { endpoint });

export const listNotifications = (q: { unread?: boolean; limit?: number } = {}) => {
  const params = new URLSearchParams();
  if (q.unread) params.set('unread', 'true');
  if (q.limit) params.set('limit', String(q.limit));
  const qs = params.toString();
  return request<NotificationsPage>('GET', `/api/notifications${qs ? `?${qs}` : ''}`);
};

export const markNotificationRead = (id: string) =>
  request<null>('POST', `/api/notifications/${id}/read`);

export const markAllNotificationsRead = () => request<null>('POST', '/api/notifications/read-all');

export const getNotifPreferences = () =>
  request<NotifPreferences>('GET', '/api/notifications/preferences');

export const patchNotifPreferences = (body: Partial<NotifPreferences>) =>
  request<null>('PATCH', '/api/notifications/preferences', body);

// --- Project storyboard ------------------------------------------------------

export interface ProjectStoryboard {
  project_id: string;
  target_workflow: string | null;
  markdown: string;
  model: string;
  updated_at: string;
}

export const getStoryboard = (orgId: string, projectId: string) =>
  request<ProjectStoryboard>(
    'GET',
    `/api/business/organizations/${orgId}/projects/${projectId}/storyboard`,
  );

export const generateStoryboard = (
  orgId: string,
  projectId: string,
  body: { target_workflow?: string; lang?: string },
) =>
  request<ProjectStoryboard>(
    'POST',
    `/api/business/organizations/${orgId}/projects/${projectId}/storyboard`,
    body,
  );

// --- Voice Assistant (B2B) ---------------------------------------------------

/**
 * Build the WebSocket URL for the voice-assistant endpoint from an explicit
 * API base URL. The protocol swap (https→wss, http→ws) is applied here.
 *
 * Accepting `apiBase` as a parameter makes this function unit-testable without
 * mocking the module-level `API_BASE` constant. It is re-exported from
 * `voice-assistant.ts` so consumers import from a single source.
 */
export function buildWsUrl(
  apiBase: string,
  orgId: string,
  opts: { project_id?: string; member_id?: string } = {},
): string {
  const base = apiBase
    .replace(/\/+$/, '')
    .replace(/^https:\/\//, 'wss://')
    .replace(/^http:\/\//, 'ws://');
  const path = `${base}/api/business/organizations/${orgId}/voice-assistant`;
  const params = new URLSearchParams();
  if (opts.project_id) params.set('project_id', opts.project_id);
  if (opts.member_id) params.set('member_id', opts.member_id);
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

/**
 * Build the WebSocket URL for the voice-assistant endpoint using the
 * module-level `API_BASE`. Convenience wrapper around `buildWsUrl`.
 */
export function voiceAssistantWsUrl(
  orgId: string,
  opts: { project_id?: string; member_id?: string } = {},
): string {
  return buildWsUrl(API_BASE, orgId, opts);
}

// --- Help Assistant (B2B) ----------------------------------------------------

/**
 * Build the WebSocket URL for the help-assistant endpoint from an explicit
 * API base URL. Protocol swap (https→wss, http→ws) is applied here.
 *
 * Parameterised for unit-testability (no dependency on module-level API_BASE).
 * The caller is responsible for appending `?token=` before connecting.
 */
export function buildHelpAssistantWsUrl(apiBase: string, orgId: string): string {
  const base = apiBase
    .replace(/\/+$/, '')
    .replace(/^https:\/\//, 'wss://')
    .replace(/^http:\/\//, 'ws://');
  return `${base}/api/business/organizations/${orgId}/help-assistant`;
}

/**
 * Build the WebSocket URL for the help-assistant endpoint using the
 * module-level `API_BASE`. Convenience wrapper around `buildHelpAssistantWsUrl`.
 */
export function helpAssistantWsUrl(orgId: string): string {
  return buildHelpAssistantWsUrl(API_BASE, orgId);
}

// --- Translated phone calls (spec 0111) --------------------------------------

/**
 * A quote is deliberately the SAME gate as placing the call: if the policy would
 * refuse the call, the quote refuses too. A price shown for a call that is then
 * rejected is worse than showing no price at all.
 */
export interface VoipQuote {
  /** Masked form only — the quote payload reaches a browser console. */
  destination: string;
  country: string;
  price_per_minute: string;
  /** The part of it charged for every minute started; the rest is by the second. */
  per_started_minute?: string | null;
  currency: string;
  reserve_credits: number;
  estimated_minutes: number;
  balance_credits: number;
  engine_id: string;
  recording: boolean;
  transcription: boolean;
  consent_policy: string;
  /** Set when an announcement will be played, and in which language. */
  disclosure_language: string | null;
  /** The org's stored default tier, set aside because a phone call cannot run it. */
  ignored_default_engine?: string | null;
  /** Priced from a rate older than the fresh window, with a safety margin added. */
  rate_stale?: boolean;
  rate_age_days?: number | null;
  /** Per-minute price split into lines that sum to `price_per_minute`. */
  breakdown?: import('../scripts/price-breakdown').PriceBreakdown | null;
  /** Numbers that may be presented, the org's default first. */
  caller_id_options?: { e164: string; default: boolean; source: 'organization' | 'deployment' }[];
  /** The number the recipient's phone will show; null while no caller id resolves. */
  caller_id_presented?: string | null;
  /** Per capture, why it is NOT on for this quote (null = it is). */
  capture_blocked?: {
    recording: string | null;
    transcription: string | null;
    ai_analysis: string | null;
  };
}

export interface VoipCallSummary {
  id: string;
  status: string;
  failure_reason: string | null;
  direction: string;
  recipient_country: string;
  /** `+39••••1234`. The full number is on the detail endpoint only. */
  recipient_masked: string;
  source_language: string;
  target_language: string;
  engine_id: string;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number | null;
  credits_consumed: number;
  recording_status: string;
  transcription_status: string;
  consent_status: string;
  project_id: string | null;
  project_name: string | null;
  /** True when nobody answered in time — a fact, not an inference (spec 0116). */
  missed?: boolean;
  contact_name?: string | null;
}

export interface VoipCallDetail extends Omit<VoipCallSummary, 'recipient_masked'> {
  session_id: string;
  /** The full E.164 number. This endpoint is the only place it is returned. */
  recipient_e164: string;
  quoted_price_per_min: string | null;
  /** The part of it charged per started minute; null on a call charged by the second. */
  quoted_per_started_minute?: string | null;
  /** When the callee picked up; null if they never did. */
  answered_at?: string | null;
  /** The number the call was placed FROM, as the recipient saw it. */
  caller_e164?: string | null;
  /** Why a capture is NOT happening (`not_requested`, `org_disabled`, `deployment_disabled`,
   *  `needs_transcript`); null when it is. */
  recording_reason?: string | null;
  transcription_reason?: string | null;
  ai_analysis_reason?: string | null;
  ai_analysis_error?: string | null;
  recording_error?: string | null;
  /** Credits held when the call was placed; null on calls that predate the field. */
  reserved_credits?: number | null;
  /** The provider's own reason the call ended, and the SIP code. Null = not reported. */
  hangup_cause?: string | null;
  sip_code?: number | null;
  consent_method?: string | null;
  /** What the customer was shown when they pressed Call. */
  quote_snapshot?: {
    engine_id: string;
    price_per_minute: string;
    estimated_minutes: number;
    reserve_credits: number;
    /** The lines the caller was shown. Absent on calls placed before they were kept. */
    breakdown?: import('../scripts/price-breakdown').PriceBreakdown | null;
    rate: {
      outcome: string;
      stale: boolean;
      matched_prefix: string | null;
      age_secs: number | null;
    };
  } | null;
  provider_leg_ids?: string[];
  provider?: string;
  provider_region?: string | null;
  billed_sec?: number | null;
  provider_cost_reason?: string | null;
  /**
   * `'pending'` until the provider rates the leg, then `'final'`.
   *
   * A status and not a number, on purpose (spec 0112 R6). What the leg cost us and the
   * margin we made on it are business-internal and never leave the server — the same
   * rule `engine/metadata.rs` enforces for the engine catalogue. What the customer
   * agreed to and what they paid are above, and both are still here.
   *
   * Reported as pending rather than as zero, because a zero reads as "this call was
   * free", which is a very different claim from "not rated yet".
   */
  cost_status: 'pending' | 'final';
  /** Who was called, when the address book knew. Null once that contact is deleted. */
  contact_id: string | null;
  contact_name: string | null;
  /**
   * Whether this call has a recording available through the VoIP-specific recording
   * endpoint (hotfix 0.16.1). A phone call is never room-recorded — it is a telephone
   * leg, not a WebRTC room — so this is the only reliable signal for it; `recording_status`
   * describes capture in progress, not whether a played-back file exists afterwards.
   */
  recording_available: boolean;
  /**
   * Whether AI summary/sentiment analysis was requested for this call (server hotfix
   * 1.58.5, `VoipDialRequest.ai_analysis` at dial time). `undefined` on an older server
   * that has not shipped the field yet — treated as unknown, never as a negative, so a
   * missing field does not read as "this call explicitly opted out."
   */
  /** Left out of the analytics by an admin. */
  is_test?: boolean;
  ai_analysis_requested?: boolean;
  ai_tasks?: import('../scripts/phone-capture').AiTasks;
}

export interface VoipSettings {
  enabled: boolean;
  home_country: string | null;
  allowed_countries: string[];
  blocked_countries: string[];
  allow_international: boolean;
  consent_policy: string;
  consent_refused_action: string;
  recording_enabled: boolean;
  transcription_enabled: boolean;
  /** What this deployment can capture at all, whatever the organisation chose. */
  capture_available?: import('../scripts/phone-capture').CaptureAvailable;
  ai_analysis_enabled: boolean;
  ai_summary_enabled?: boolean;
  ai_sentiment_enabled?: boolean;
  max_call_minutes: number;
  max_concurrent_per_user: number;
  max_concurrent_per_org: number;
  default_engine_id: string | null;
  require_project: boolean;
  /** Days a call recording is kept; 0 or null = until deleted by hand. */
  recording_retention_days?: number | null;
}

export interface VoipDialRequest {
  destination: string;
  source_language: string;
  target_language: string;
  engine_id?: string;
  project_id?: string | null;
  caller_id?: string | null;
  record?: boolean;
  transcribe?: boolean;
  ai_analysis?: boolean;
  /** Each half on its own; absent = follow `ai_analysis` (older servers ignore these). */
  ai_summary?: boolean;
  ai_sentiment?: boolean;
  estimated_minutes?: number;
  /** One key per click; a repeat returns the existing call instead of dialling again. */
  attempt_key?: string;
}

export interface VoipCallCreated {
  call_id: string;
  session_id: string;
  /**
   * The room the telephone was joined into, so the caller's browser can join it too.
   *
   * A translated phone call is a room with a telephone in it. Without joining, the caller
   * is not in their own call: the engine translates a speaker into the room's *other*
   * languages, and a room holding only the phone has none.
   */
  room?: string | null;
  status: string;
  reserved_credits: number;
  price_per_minute: string;
}

export function quoteVoipCall(
  orgId: string,
  body: Partial<VoipDialRequest> & { destination: string },
): Promise<ApiResult<VoipQuote>> {
  return request('POST', `/api/business/organizations/${orgId}/voip/quote`, body);
}

export function dialVoipCall(
  orgId: string,
  body: VoipDialRequest,
): Promise<ApiResult<VoipCallCreated>> {
  return request('POST', `/api/business/organizations/${orgId}/voip/calls`, body);
}

export function getVoipCalls(
  orgId: string,
  opts: { projectId?: string; page?: number; limit?: number } = {},
): Promise<ApiResult<{ calls: VoipCallSummary[]; page: number; limit: number }>> {
  const q = new URLSearchParams();
  if (opts.projectId) q.set('project_id', opts.projectId);
  if (opts.page) q.set('page', String(opts.page));
  if (opts.limit) q.set('limit', String(opts.limit));
  const qs = q.toString();
  return request('GET', `/api/business/organizations/${orgId}/voip/calls${qs ? `?${qs}` : ''}`);
}

export function getVoipCall(orgId: string, callId: string): Promise<ApiResult<VoipCallDetail>> {
  return request('GET', `/api/business/organizations/${orgId}/voip/calls/${callId}`);
}

export interface VoipVideoInvite {
  /** The link to share. Carries a signed ticket, never the room code itself. */
  url: string;
  expires_at: string;
}

/**
 * Offer the recipient a browser room for video.
 *
 * They are on a telephone, so there is no channel from here to them — the caller is
 * already talking to the person and passes the link on however they like.
 */
export function createVoipVideoInvite(
  orgId: string,
  callId: string,
): Promise<ApiResult<VoipVideoInvite>> {
  return request(
    'POST',
    `/api/business/organizations/${orgId}/voip/calls/${callId}/video-invite`,
    {},
  );
}

export function hangUpVoipCall(orgId: string, callId: string): Promise<ApiResult<unknown>> {
  return request('POST', `/api/business/organizations/${orgId}/voip/calls/${callId}/hangup`);
}

/** The operator's keypad: DTMF digits (`0-9 * # A-D`, `w` = pause) to the far party. */
export function sendVoipDtmf(
  orgId: string,
  callId: string,
  digits: string,
): Promise<ApiResult<{ sent: boolean }>> {
  return request('POST', `/api/business/organizations/${orgId}/voip/calls/${callId}/dtmf`, {
    digits,
  });
}

/**
 * A short-lived signed URL to this call's own recording (hotfix 0.16.1) — distinct from
 * the browser room-recording endpoint above, which a telephone leg never populates.
 *
 * 404 `{"error":"recording_unavailable"}` when the call has none (mapped through
 * `refusalKey` like every other voip error code). Fetched on demand — the URL expires, so
 * it is never cached alongside the call detail.
 */
export function getVoipCallRecording(
  orgId: string,
  callId: string,
): Promise<ApiResult<{ url: string; expires_at: string }>> {
  return request('GET', `/api/business/organizations/${orgId}/voip/calls/${callId}/recording`);
}

// --- Number order regulatory requirements (spec 0119) ------------------------

/** A structured mailing address, exactly the shape the server's `AddressJson` accepts. */
export interface AddressValue {
  first_name: string;
  last_name: string;
  business_name: string;
  street_address: string;
  extended_address?: string | null;
  locality: string;
  administrative_area?: string | null;
  postal_code: string;
  country_code: string;
}

/** How the server tells 'value' apart: a document is fulfilled through the upload
 *  route, never through a raw value in the PUT body. */
export type RequirementKind = 'textual' | 'address' | 'document';

export interface RequirementDocumentInfo {
  av_scan_status: 'pending' | 'passed' | 'failed';
}

/** One requirement entry, exactly `{id,name,description,example,kind,value?,document?}`. */
export interface RequirementItem {
  id: string;
  name: string;
  description: string;
  example: string;
  kind: RequirementKind;
  value?: string | AddressValue;
  document?: RequirementDocumentInfo;
}

export interface RequirementsGroupView {
  status: string;
  /** Whether a previously approved set of documents was applied to this group. */
  reused: boolean;
}

/** The full discovery/submission view (`GET`/`PUT .../requirements`). */
export interface RequirementsView {
  status: string;
  status_reason: string | null;
  group: RequirementsGroupView;
  requirements: RequirementItem[];
}

export interface RequirementValueInput {
  requirement_id: string;
  value: string | AddressValue;
}

export const getNumberRequirements = (orgId: string, numberId: string) =>
  request<RequirementsView>(
    'GET',
    `/api/business/organizations/${orgId}/voip/numbers/${numberId}/requirements`,
  );

export const putNumberRequirements = (
  orgId: string,
  numberId: string,
  values: RequirementValueInput[],
) =>
  request<RequirementsView>(
    'PUT',
    `/api/business/organizations/${orgId}/voip/numbers/${numberId}/requirements`,
    { values },
  );

export const submitNumberRequirements = (orgId: string, numberId: string) =>
  request<{ status: string }>(
    'POST',
    `/api/business/organizations/${orgId}/voip/numbers/${numberId}/requirements/submit`,
  );

export const refreshNumberRequirements = (orgId: string, numberId: string) =>
  request<{ status: string; status_reason: string | null }>(
    'POST',
    `/api/business/organizations/${orgId}/voip/numbers/${numberId}/requirements/refresh`,
  );

export interface RequirementDocumentUploaded {
  requirement_id: string;
  document: RequirementDocumentInfo;
}

/**
 * Upload a document for one requirement (multipart — the JSON `request` helper can't
 * carry a file). Field order matters: `requirement_id` MUST be appended before `file`,
 * mirroring the existing `uploadVoiceMessage` pattern and the server's streaming
 * multipart reader, which reads fields in the order they arrive.
 */
export async function uploadRequirementDocument(
  orgId: string,
  numberId: string,
  requirementId: string,
  file: File,
): Promise<ApiResult<RequirementDocumentUploaded>> {
  try {
    const form = new FormData();
    form.append('requirement_id', requirementId);
    form.append('file', file, file.name);
    const res = await fetch(
      `${API_BASE}/api/business/organizations/${orgId}/voip/numbers/${numberId}/requirements/documents`,
      { method: 'POST', headers: { ...authHeaders() }, body: form },
    );
    const data =
      res.status !== 204
        ? ((await res.json().catch(() => null)) as RequirementDocumentUploaded | null)
        : null;
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

/** `GET …/voip/diagnostics` (admin) — why a destination would or would not be dialled. */
export interface VoipDiagnostics {
  destination: string;
  /** The number as the carrier would be asked to dial it (admin-only route). */
  normalized_destination?: string;
  country: string;
  number_type: string | null;
  provider: { id: string; region: string; eu_telephony: boolean };
  engine: {
    id?: string;
    display_name?: string;
    ignored_default?: string | null;
    requested?: string | null;
    error?: string;
  };
  quote:
    | {
        ok: true;
        price_per_minute: string | number;
        per_started_minute?: string | number | null;
        reserve_credits: number;
        estimated_minutes: number;
        provider_cost_per_minute?: string | number;
        markup_amount?: string | number | null;
        markup_percent?: string | number | null;
        breakdown?: import('../scripts/price-breakdown').PriceBreakdown | null;
      }
    | { ok: false; refusal: string }
    | null;
  caller_id: { ok: boolean; resolved: string | null };
  permission: { allowed: boolean; reason: string | null; detail: string | null };
  rate: {
    outcome: string;
    matched_prefix: string | null;
    age_secs: number | null;
    origination: string | null;
    stale: boolean | null;
    /** The price comes from a call the carrier has already invoiced, not from its deck. */
    observed?: boolean | null;
    /** What pricing uses: the raw rate, plus the safety margin when it is not recent. */
    cost_per_minute?: string | number | null;
    /** The carrier's deck rate before any stale margin. */
    raw_cost_per_minute?: string | number | null;
    stale_margin_percent?: number | null;
    fetched_at?: string | null;
    fresh_until?: string | null;
    expires_at?: string | null;
  };
  balance_credits: number;
}

export function getVoipDiagnostics(
  orgId: string,
  to: string,
  engineId?: string,
): Promise<ApiResult<VoipDiagnostics>> {
  // `+` MUST be percent-encoded: a bare one reaches the server as a space.
  const q = new URLSearchParams({ to });
  if (engineId) q.set('engine_id', engineId);
  return request('GET', `/api/business/organizations/${orgId}/voip/diagnostics?${q.toString()}`);
}

export function getVoipSettings(orgId: string): Promise<ApiResult<VoipSettings>> {
  return request('GET', `/api/business/organizations/${orgId}/voip/settings`);
}

export function saveVoipSettings(
  orgId: string,
  body: Partial<VoipSettings> & { enabled: boolean },
): Promise<ApiResult<VoipSettings>> {
  return request('PUT', `/api/business/organizations/${orgId}/voip/settings`, body);
}

/** One of the organisation's own telephone numbers (spec 0112 R3). */
export interface VoipNumber {
  id: string;
  e164: string;
  country: string;
  label: string | null;
  is_default: boolean;
  inbound_enabled: boolean;
  outbound_enabled: boolean;
  /** 'pending' | 'verified' | 'rejected'. Only a verified number may be presented. */
  verification_status: string;
  /** 'ordering' | 'pending_regulatory' | 'regulatory_review' | 'regulatory_rejected' | 'active' | 'suspended' | 'releasing' | 'released' | 'failed'. */
  status?: string;
  status_reason?: string | null;
  /** What the customer pays each month, as a decimal string. */
  customer_monthly_usd?: string | null;
  next_renewal_at?: string | null;
  /** The owner chose not to renew: the line is given back at `next_renewal_at`. */
  cancel_at_period_end?: boolean;
  regulatory_requirement?: string | null;
}

/**
 * The organisation's numbers, every one of them.
 *
 * Rows that cannot be presented as caller id yet come back too, carrying the state that
 * says so — hiding a number stuck in `pending` from the admin who has to chase it would
 * be the wrong kind of tidy. Deciding which are *usable* is `usableCallerIds` in
 * `scripts/phone-catalogue.ts`, and the server re-checks it on the way out.
 */
/** The line calls are presented from when the organisation owns no usable number. */
export interface VoipDefaultLine {
  provided_by: string;
  /** Present for admins only; members get `masked`. */
  e164?: string | null;
  masked: string;
}

export function listVoipNumbers(
  orgId: string,
  includeReleased = false,
): Promise<
  ApiResult<{
    numbers: VoipNumber[];
    default_line?: VoipDefaultLine | null;
    /** Why no number here can take calls yet; null when they can. */
    inbound_blocker?: string | null;
  }>
> {
  return request(
    'GET',
    `/api/business/organizations/${orgId}/voip/numbers${includeReleased ? '?include_released=true' : ''}`,
  );
}

// --- Buying and keeping numbers (spec 0115) ----------------------------------

/** One number on offer. Prices are what the CUSTOMER pays; ours never cross the wire. */
export interface VoipNumberOffer {
  e164: string;
  country: string;
  kind: string;
  /** Decimal strings, not numbers: money does not travel as a float. */
  monthly: string;
  setup: string;
  /** First month plus set-up, summed in decimal on the server. */
  total_due_now?: string;
  currency: string;
  regulatory_requirement: string | null;
  /** null or absent = the carrier did not say, which is not a "no". */
  sms?: boolean | null;
  emergency?: boolean | null;
}

export interface NumberSearchQuery {
  country: string;
  areaCode?: string;
  kind?: string;
  limit?: number;
}

export function searchVoipNumbers(
  orgId: string,
  q: NumberSearchQuery,
): Promise<ApiResult<{ offers: VoipNumberOffer[]; required_documents?: string[] | null }>> {
  const params = new URLSearchParams({ country: q.country });
  if (q.areaCode) params.set('area_code', q.areaCode);
  if (q.kind) params.set('kind', q.kind);
  if (q.limit) params.set('limit', String(q.limit));
  return request(
    'GET',
    `/api/business/organizations/${orgId}/voip/numbers/search?${params.toString()}`,
  );
}

/**
 * Buy one.
 *
 * `purchase_key` is generated by the caller and must survive a retry: the same key buys
 * the same number once. Without it a timeout turns into a second number the organisation
 * pays for monthly, for ever, without having asked.
 */
export function buyVoipNumber(
  orgId: string,
  body: {
    e164: string;
    country: string;
    area_code?: string;
    kind?: string;
    purchase_key: string;
  },
): Promise<
  ApiResult<{ id: string; e164: string; status: string; monthly: string; setup: string }>
> {
  return request('POST', `/api/business/organizations/${orgId}/voip/numbers`, body);
}

export function verifyVoipNumber(
  orgId: string,
  numberId: string,
): Promise<ApiResult<{ verification_status: string; method: string; code: string | null }>> {
  return request('POST', `/api/business/organizations/${orgId}/voip/numbers/${numberId}/verify`);
}

export function checkVoipVerification(
  orgId: string,
  numberId: string,
): Promise<ApiResult<{ verification_status: string }>> {
  return request(
    'POST',
    `/api/business/organizations/${orgId}/voip/numbers/${numberId}/verify/check`,
  );
}

/** Give a number back. Irreversible: somebody else may hold it an hour later. */
export function releaseVoipNumber(orgId: string, numberId: string): Promise<ApiResult<unknown>> {
  return request('DELETE', `/api/business/organizations/${orgId}/voip/numbers/${numberId}`);
}

/** Stop (or resume) renewing a number; it is released when the paid period ends. */
export function setVoipNumberRenewal(
  orgId: string,
  numberId: string,
  cancel: boolean,
): Promise<ApiResult<{ cancel_at_period_end: boolean; ends_at: string | null }>> {
  return request('POST', `/api/business/organizations/${orgId}/voip/numbers/${numberId}/renewal`, {
    cancel,
  });
}

/** What happens when somebody calls a number (spec 0116). */
export interface VoipRouting {
  ring_mode: 'owners' | 'users' | 'team';
  ring_user_ids: string[];
  ring_team_id: string | null;
  ring_seconds: number;
  no_answer_action: 'voicemail' | 'forward' | 'refuse';
  forward_to: string | null;
  stranger_language: string | null;
  project_id?: string | null;
  record?: boolean;
  transcribe?: boolean;
  consent_policy?: 'notice_only' | 'press_key';
}

/**
 * Reading an unconfigured number returns the DEFAULTS, not a 404 — the form opens showing
 * what will actually happen (ring the owners, take a message) rather than blank.
 */
export function getVoipRouting(orgId: string, numberId: string): Promise<ApiResult<VoipRouting>> {
  return request('GET', `/api/business/organizations/${orgId}/voip/numbers/${numberId}/routing`);
}

export function saveVoipRouting(
  orgId: string,
  numberId: string,
  body: VoipRouting,
): Promise<ApiResult<unknown>> {
  return request(
    'PUT',
    `/api/business/organizations/${orgId}/voip/numbers/${numberId}/routing`,
    body,
  );
}

/** A number's opening times (spec 0118). Minutes from midnight, Monday first. */
export interface VoipHours {
  configured: boolean;
  timezone?: string;
  opens_at?: number[];
  closes_at?: number[];
  closed_action?: 'voicemail' | 'forward' | 'refuse';
  closed_forward_to?: string | null;
}

/**
 * `configured: false` rather than a 404: "no hours" is a real and meaningful state — the
 * number is always open — and the screen has to be able to say so.
 */
export function getVoipHours(orgId: string, numberId: string): Promise<ApiResult<VoipHours>> {
  return request('GET', `/api/business/organizations/${orgId}/voip/numbers/${numberId}/hours`);
}

export function saveVoipHours(
  orgId: string,
  numberId: string,
  body: {
    timezone: string;
    opens_at: number[];
    closes_at: number[];
    closed_action: string;
    closed_forward_to?: string | null;
  },
): Promise<ApiResult<unknown>> {
  return request(
    'PUT',
    `/api/business/organizations/${orgId}/voip/numbers/${numberId}/hours`,
    body,
  );
}

/** Back to always open. */
export function clearVoipHours(orgId: string, numberId: string): Promise<ApiResult<unknown>> {
  return request('DELETE', `/api/business/organizations/${orgId}/voip/numbers/${numberId}/hours`);
}

/** Take a ringing inbound call. First to claim it wins. */
export function answerVoipCall(
  orgId: string,
  callId: string,
  /** What the person picking up speaks: the caller is translated into it. */
  language: string,
): Promise<ApiResult<{ room: string | null }>> {
  return request('POST', `/api/business/organizations/${orgId}/voip/calls/${callId}/answer`, {
    language,
  });
}

export interface IncomingCall {
  id: string;
  /** The contact's name, or the masked number. */
  from: string;
  /** Which of our numbers was rung. */
  to: string | null;
  language: string;
}

/** The calls ringing for me right now. */
export function getIncomingCalls(orgId: string): Promise<ApiResult<{ calls: IncomingCall[] }>> {
  return request('GET', `/api/business/organizations/${orgId}/voip/incoming`);
}

/** Take calls on this number, or stop (admin). */
export function setNumberInbound(
  orgId: string,
  numberId: string,
  enabled: boolean,
): Promise<ApiResult<{ inbound_enabled: boolean }>> {
  return request('PUT', `/api/business/organizations/${orgId}/voip/numbers/${numberId}/inbound`, {
    enabled,
  });
}

// --- Telephony analytics (spec 0117) -----------------------------------------

export interface VoipBucket {
  label: string;
  calls: number;
  credits: number;
}

export interface VoipAnalytics {
  days: number;
  totals: {
    calls: number;
    inbound: number;
    outbound: number;
    answered: number;
    missed: number;
    seconds: number;
    credits: number;
  };
  by_country: VoipBucket[];
  by_language: VoipBucket[];
  by_tier: VoipBucket[];
  by_project: VoipBucket[];
  /** How calls ended (hangup cause, failure reason or status) and how consent went. */
  by_outcome?: VoipBucket[];
  by_consent?: VoipBucket[];
  /** Completed calls whose carrier cost has not been matched yet. */
  test_calls_excluded?: number;
  calls_awaiting_carrier_match?: number;
  calls_by_day: { day: string; calls: number; seconds?: number }[];
  /** From the ledger: what was actually PAID, including numbers bought and renewed. */
  telephony_credits_spent: number;
  /** The same figure, split: what calls cost (net of the hold handed back) and what numbers cost. */
  calls_credits_spent?: number;
  numbers_credits_spent?: number;
}

/** Count a call as business activity, or not (admin). Analytics only: it stays on the bill. */
export function markCallAsTest(
  orgId: string,
  callId: string,
  isTest: boolean,
): Promise<ApiResult<{ is_test: boolean }>> {
  return request('PUT', `/api/business/organizations/${orgId}/voip/calls/${callId}/test`, {
    is_test: isTest,
  });
}

/** Rebuild a failed transcript from the call's recording. Free of charge. */
export function retryCallTranscript(
  orgId: string,
  callId: string,
): Promise<ApiResult<{ status: string }>> {
  return request(
    'POST',
    `/api/business/organizations/${orgId}/voip/calls/${callId}/transcript/retry`,
  );
}

/** Ask for the failed half of a call's analysis again. 409 when nothing can be retried. */
export function retryCallAnalysis(
  orgId: string,
  callId: string,
): Promise<ApiResult<{ reopened: number }>> {
  return request('POST', `/api/business/organizations/${orgId}/voip/calls/${callId}/ai/retry`);
}

/** Admin only — spend is financial data, the same gate the credits endpoint uses. */
export function getVoipAnalytics(orgId: string, days = 30): Promise<ApiResult<VoipAnalytics>> {
  return request('GET', `/api/business/organizations/${orgId}/voip/analytics?days=${days}`);
}

// --- Contacts (spec 0114) ----------------------------------------------------

export interface VoipContactNumber {
  id?: string;
  e164: string;
  label: string | null;
  /** The language THIS number speaks — not the person's. */
  language: string | null;
  country?: string | null;
  is_primary: boolean;
}

export interface VoipContactSummary {
  id: string;
  name: string;
  company: string | null;
  role: string | null;
  notes: string | null;
  tags: string[];
  email: string | null;
}

export interface VoipContactDetail extends VoipContactSummary {
  numbers: VoipContactNumber[];
  projects: { id: string; name: string }[];
}

export interface VoipContactBody {
  name: string;
  company?: string | null;
  role?: string | null;
  notes?: string | null;
  tags?: string[];
  email?: string | null;
  numbers?: Partial<VoipContactNumber>[];
  project_ids?: string[];
}

export interface ContactQuery {
  q?: string;
  projectId?: string;
  tag?: string;
  language?: string;
  page?: number;
  limit?: number;
}

export function listVoipContacts(
  orgId: string,
  opts: ContactQuery = {},
): Promise<ApiResult<{ contacts: VoipContactSummary[]; page: number; limit: number }>> {
  const q = new URLSearchParams();
  if (opts.q) q.set('q', opts.q);
  if (opts.projectId) q.set('project_id', opts.projectId);
  if (opts.tag) q.set('tag', opts.tag);
  if (opts.language) q.set('language', opts.language);
  if (opts.page) q.set('page', String(opts.page));
  if (opts.limit) q.set('limit', String(opts.limit));
  const qs = q.toString();
  return request('GET', `/api/business/organizations/${orgId}/voip/contacts${qs ? `?${qs}` : ''}`);
}

export function createVoipContact(
  orgId: string,
  body: VoipContactBody,
): Promise<ApiResult<{ id: string }>> {
  return request('POST', `/api/business/organizations/${orgId}/voip/contacts`, body);
}

export function getVoipContact(
  orgId: string,
  contactId: string,
): Promise<ApiResult<VoipContactDetail>> {
  return request('GET', `/api/business/organizations/${orgId}/voip/contacts/${contactId}`);
}

export function updateVoipContact(
  orgId: string,
  contactId: string,
  body: VoipContactBody,
): Promise<ApiResult<unknown>> {
  return request('PATCH', `/api/business/organizations/${orgId}/voip/contacts/${contactId}`, body);
}

export function deleteVoipContact(orgId: string, contactId: string): Promise<ApiResult<unknown>> {
  return request('DELETE', `/api/business/organizations/${orgId}/voip/contacts/${contactId}`);
}

/**
 * Who holds this number? A 404 means nobody, which is normal rather than an error — it is
 * how the call page decides whether to offer to save the number it just dialled.
 */
export function lookupVoipContact(
  orgId: string,
  e164: string,
): Promise<
  ApiResult<{ id: string; name: string; company: string | null; language: string | null }>
> {
  return request(
    'GET',
    `/api/business/organizations/${orgId}/voip/contacts/lookup?e164=${encodeURIComponent(e164)}`,
  );
}

// --- Live Connect (spec 0121) --------------------------------------------------

export type LiveSessionStatus = 'waiting' | 'active' | 'ended' | 'expired';

export interface LiveSessionRow {
  id: string;
  status: LiveSessionStatus;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
  end_reason: string | null;
  duration_secs: number | null;
  host_lang: string;
  desk: { id: string; name: string | null; location_label: string | null } | null;
  project: { id: string; name: string | null } | null;
  guest: { name: string | null; lang: string | null };
  staff_name: string | null;
  credits: number;
  has_transcript: boolean;
}

export interface LiveSessionsPage {
  sessions: LiveSessionRow[];
  total: number;
  limit: number;
  offset: number;
}

export interface LiveSessionsQuery {
  status?: LiveSessionStatus;
  project_id?: string;
  desk_id?: string;
  /** RFC 3339 instants bounding when the conversation was created. */
  from?: string;
  to?: string;
  /** The server clamps this to 1–100. */
  limit?: number;
  offset?: number;
}

export interface LiveParticipant {
  peer_id: string;
  role: 'host' | 'guest' | 'staff' | string;
  display_name: string;
  lang: string;
}

export interface LiveUtterance {
  at: string;
  offset_ms: number | null;
  speaker_id: string;
  speaker_name: string;
  original_lang: string;
  /** What was said, as spoken. Never replaced by the translation. */
  original: string;
  /** The translation into the requested `lang`, when one was captured. */
  translation: string | null;
  translations: Record<string, string>;
}

export interface LiveTimelineEvent {
  at: string;
  kind: string;
  detail: unknown;
}

export interface LiveSessionDetail {
  session: LiveSessionRow;
  participants: LiveParticipant[];
  utterances: LiveUtterance[];
  /** Present for owners and admins only. */
  events?: LiveTimelineEvent[];
}

export type LiveUsageGroup = 'desk' | 'project' | 'day';

export interface LiveUsageQuery {
  group?: LiveUsageGroup;
  from?: string;
  to?: string;
}

export interface LiveUsageRow {
  key: string;
  label: string;
  sessions: number;
  credits: number;
}

export interface LiveOpenSession {
  session_id: string;
  status: 'waiting' | 'active' | string;
  desk: string | null;
  started_at: string | null;
  credits: number;
}

export interface LiveUsage {
  group: LiveUsageGroup;
  from: string;
  to: string;
  rows: LiveUsageRow[];
  totals: { sessions: number; credits: number };
  balance: number;
  active: LiveOpenSession[];
}

export interface LiveDesk {
  id: string;
  org_id: string;
  project_id: string | null;
  name: string;
  location_label: string | null;
  default_lang: string;
  languages: string[];
  public_id: string;
  status: 'active' | 'revoked' | string;
  created_at: string;
}

export interface LiveDeskInput {
  name: string;
  location_label?: string;
  default_lang: string;
  languages?: string[];
  /** Mandatory: a business conversation belongs to a project. */
  project_id: string;
}

export type LiveDeskPatch = Partial<LiveDeskInput>;

/** What an admin prints. The URL is the credential: it goes into a generated asset, nowhere else. */
export interface LiveDeskQr {
  url: string;
  public_id: string;
  status: string;
  name: string;
  location_label: string | null;
}

export interface MyLiveDesk {
  id: string;
  org_id: string;
  org_name: string;
  name: string;
  location_label: string | null;
  default_lang: string;
  waiting: number;
}

export interface WaitingGuest {
  session_id: string;
  guest_name: string;
  guest_lang: string;
  waited_secs: number;
}

const liveBase = (orgId: string) => `/api/business/organizations/${orgId}/live`;

export const listLiveSessions = (orgId: string, q: LiveSessionsQuery = {}) => {
  const params = new URLSearchParams();
  if (q.status) params.set('status', q.status);
  if (q.project_id) params.set('project_id', q.project_id);
  if (q.desk_id) params.set('desk_id', q.desk_id);
  if (q.from) params.set('from', q.from);
  if (q.to) params.set('to', q.to);
  if (q.limit) params.set('limit', String(q.limit));
  if (q.offset) params.set('offset', String(q.offset));
  const qs = params.toString();
  return request<LiveSessionsPage>('GET', `${liveBase(orgId)}/sessions${qs ? `?${qs}` : ''}`);
};

/** `lang` asks for each utterance's translation into that language, beside the original. */
export const getLiveSession = (orgId: string, sessionId: string, lang?: string) =>
  request<LiveSessionDetail>(
    'GET',
    `${liveBase(orgId)}/sessions/${encodeURIComponent(sessionId)}${
      lang ? `?lang=${encodeURIComponent(lang)}` : ''
    }`,
  );

/** Org admin: erases the conversation's content; billing records stay. 409 while it is open. */
export const deleteLiveSession = (orgId: string, sessionId: string) =>
  request<{ erased: boolean }>(
    'DELETE',
    `${liveBase(orgId)}/sessions/${encodeURIComponent(sessionId)}`,
  );

export const getLiveUsage = (orgId: string, q: LiveUsageQuery = {}) => {
  const params = new URLSearchParams();
  if (q.group) params.set('group', q.group);
  if (q.from) params.set('from', q.from);
  if (q.to) params.set('to', q.to);
  const qs = params.toString();
  return request<LiveUsage>('GET', `${liveBase(orgId)}/usage${qs ? `?${qs}` : ''}`);
};

export const listLiveDesks = (orgId: string) =>
  request<{ desks: LiveDesk[] }>('GET', `${liveBase(orgId)}/desks`);

/**
 * Create and regenerate answer with the desk's printable URL in `qr_url`. It is dropped
 * here, at the boundary: the URL is the credential, so nothing downstream can store, render
 * or log it by accident. A download asks for it again through `getLiveDeskQr`.
 */
function withoutQr<T extends object>(res: ApiResult<T & { qr_url?: unknown }>): ApiResult<T> {
  if (res.data) delete res.data.qr_url;
  return res as ApiResult<T>;
}

export const createLiveDesk = async (orgId: string, body: LiveDeskInput) =>
  withoutQr(
    await request<LiveDesk & { qr_url?: unknown }>('POST', `${liveBase(orgId)}/desks`, body),
  );

export const updateLiveDesk = (orgId: string, deskId: string, body: LiveDeskPatch) =>
  request<LiveDesk>('PATCH', `${liveBase(orgId)}/desks/${encodeURIComponent(deskId)}`, body);

export const getLiveDeskQr = (orgId: string, deskId: string) =>
  request<LiveDeskQr>('GET', `${liveBase(orgId)}/desks/${encodeURIComponent(deskId)}/qr`);

/** Closes every customer still waiting at the desk; the printed QR stops working. */
export const revokeLiveDesk = (orgId: string, deskId: string) =>
  request<{ status: string; waiting_closed: number }>(
    'POST',
    `${liveBase(orgId)}/desks/${encodeURIComponent(deskId)}/revoke`,
  );

/** A fresh QR: every earlier print stops working, waiting customers are closed, and a revoked desk is live again. */
export const regenerateLiveDesk = async (orgId: string, deskId: string) =>
  withoutQr(
    await request<LiveDesk & { qr_url?: unknown; waiting_closed: number }>(
      'POST',
      `${liveBase(orgId)}/desks/${encodeURIComponent(deskId)}/regenerate`,
    ),
  );

/** The desks of every org the caller belongs to, with how many customers are waiting at each. */
export const listMyLiveDesks = () => request<{ desks: MyLiveDesk[] }>('GET', '/api/live/my-desks');

export const getLiveDeskWaiting = (deskId: string) =>
  request<{ waiting: WaitingGuest[] }>(
    'GET',
    `/api/live/desks/${encodeURIComponent(deskId)}/waiting`,
  );

/** Stable error codes the Live Connect endpoints answer with (`{code,message}` bodies). */
const LIVE_ERROR_CODES = new Set([
  'project_not_found',
  'name_required',
  'bad_lang',
  'bad_status',
  'bad_range',
  'bad_group',
  'session_not_found',
  'desk_not_found',
  'insufficient_credits',
  'subscription_required',
  'session_active',
  'already_answered',
  'session_ended',
  'session_expired',
  'rate_limited',
  'live_disabled',
  'live_busy',
  'try_again',
]);

/**
 * Translation key (under `live.error.`) for a failed Live Connect call.
 *
 * The server answers with `{code,message}` bodies — except the role gate, whose 403/404 are
 * plain text — so the code decides first and the HTTP status is the fallback. Never returns
 * the server's English message: the UI says it in the viewer's language.
 */
export function liveErrorKey(res: { status: number; data?: unknown }): string {
  const code = (res.data as { code?: unknown } | null | undefined)?.code;
  if (typeof code === 'string' && LIVE_ERROR_CODES.has(code)) return `live.error.${code}`;
  switch (res.status) {
    case 0:
      return 'live.error.network';
    case 401:
      return 'live.error.unauthorized';
    case 402:
      return 'live.error.insufficient_credits';
    case 403:
      return 'live.error.forbidden';
    case 404:
      return 'live.error.notFound';
    case 429:
      return 'live.error.rate_limited';
    default:
      return 'live.error.generic';
  }
}

// --- Shared catalogues (public, not org-scoped) ------------------------------

/**
 * One engine as the public catalogue describes it.
 *
 * `rate_per_minute` is the user-facing rate. The raw cost and the markup behind it are
 * never serialized — `engine_info_never_leaks_cost_or_markup` in the server pins that.
 */
export interface EngineInfo {
  id: string;
  display_name: string;
  tier: string;
  description: string;
  rate_per_minute: number;
  input_languages: string[];
  output_languages: string[];
  /** Absent on an older server, which is read as "can serve a phone call". */
  capabilities?: { client_direct?: boolean };
}

export interface LanguageMetaDto {
  code: string;
  native: string;
  english: string;
  region: string;
  rtl: boolean;
  flag: string;
}

/**
 * `GET /api/engines` — which engines exist, what they cost, and the languages each one
 * can take in and emit. Unauthenticated and shared with the call app, so the dialer's
 * tier list cannot drift from the one a user sees in a room.
 */
export function getEngines(): Promise<ApiResult<{ engines: EngineInfo[] }>> {
  return request('GET', '/api/engines');
}

/**
 * `GET /api/languages` — how language codes are named, grouped and ordered.
 *
 * Served from the same embedded `languages.json` the call app reads, and cached an hour,
 * so the phone picker names a language exactly as the room does. A second vocabulary for
 * the same thing is a support ticket waiting to happen.
 */
export function getLanguageCatalogue(): Promise<
  ApiResult<{ languages: LanguageMetaDto[]; regions: string[] }>
> {
  return request('GET', '/api/languages');
}

// --- Current-org helper (persisted selection) --------------------------------

const ORG_KEY = 'voxb.org';

export function currentOrgId(): string | null {
  try {
    return localStorage.getItem(ORG_KEY);
  } catch {
    return null;
  }
}

export function setCurrentOrgId(id: string): void {
  try {
    localStorage.setItem(ORG_KEY, id);
  } catch {
    /* ignore */
  }
}

/** The signed-in user's own profile. Only the fields the dashboard shows. */
export interface MeProfile {
  email: string;
  name: string;
}

export function getMe(): Promise<ApiResult<MeProfile>> {
  return request('GET', '/api/user/me');
}

/** Confirm 18+ and the current terms: what any room asks of a person before they speak in it. */
export function acceptTerms(): Promise<ApiResult<{ consent_given: boolean }>> {
  return request('POST', '/api/user/consent', { age_confirmed: true });
}

export interface ServerVersion {
  version: string;
  commit: string;
  started_at?: string;
}

/** Public, unauthenticated: which server build is answering. */
export async function getServerVersion(): Promise<ServerVersion | null> {
  try {
    const res = await fetch(`${API_BASE}/version`);
    return res.ok ? ((await res.json()) as ServerVersion) : null;
  } catch {
    return null;
  }
}
