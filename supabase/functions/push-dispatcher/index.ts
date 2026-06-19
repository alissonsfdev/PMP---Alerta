// @ts-nocheck
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.2';

type OutboxItem = {
  id: string;
  event_type: string;
  titulo: string;
  mensagem: string;
  prioridade: 'baixa' | 'normal' | 'alta' | 'urgente';
  cidade_id: string | null;
  assistida_id: string | null;
  recipient_profiles: string[] | null;
  recipient_user_ids: string[] | null;
  deep_link: string | null;
  payload: Record<string, unknown> | null;
  attempts: number;
  max_attempts: number;
};

type DeviceToken = {
  id: string;
  usuario_id: string;
  fcm_token: string;
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const FCM_SERVICE_ACCOUNT_JSON = Deno.env.get('FCM_SERVICE_ACCOUNT_JSON') ?? '';
const APP_BASE_URL = Deno.env.get('APP_BASE_URL') ?? '';
const PUSH_DISPATCHER_CRON_SECRET = Deno.env.get('PUSH_DISPATCHER_CRON_SECRET') ?? '';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const backoffMinutesByAttempt = [1, 5, 15, 30, 60, 180];

function getBackoffMinutes(attempt: number) {
  return backoffMinutesByAttempt[Math.min(attempt, backoffMinutesByAttempt.length - 1)];
}

function createDeepLink(deepLink: string | null) {
  if (!deepLink) return `${APP_BASE_URL || ''}/dashboard`;
  if (deepLink.startsWith('http://') || deepLink.startsWith('https://')) return deepLink;
  const base = APP_BASE_URL ? APP_BASE_URL.replace(/\/$/, '') : '';
  return `${base}${deepLink.startsWith('/') ? '' : '/'}${deepLink}`;
}

// ---------- FCM HTTP v1 — OAuth2 via Service Account ----------

let cachedServiceAccount: {
  project_id: string;
  client_email: string;
  private_key: string;
} | null = null;

let cachedAccessToken: { token: string; expiresAt: number } | null = null;

function getServiceAccount() {
  if (cachedServiceAccount) return cachedServiceAccount;
  const sa = JSON.parse(FCM_SERVICE_ACCOUNT_JSON);
  cachedServiceAccount = {
    project_id: sa.project_id,
    client_email: sa.client_email,
    private_key: sa.private_key,
  };
  return cachedServiceAccount;
}

function base64url(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function importPrivateKey(pem: string): Promise<CryptoKey> {
  const pemBody = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\s/g, '');
  const binaryString = atob(pemBody);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) bytes[i] = binaryString.charCodeAt(i);

  return crypto.subtle.importKey(
    'pkcs8',
    bytes.buffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
}

async function createSignedJwt(sa: { client_email: string; private_key: string }): Promise<string> {
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const claimSet = base64url(
    JSON.stringify({
      iss: sa.client_email,
      sub: sa.client_email,
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
    }),
  );

  const signingInput = `${header}.${claimSet}`;
  const key = await importPrivateKey(sa.private_key);
  const signature = new Uint8Array(
    await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(signingInput)),
  );
  return `${signingInput}.${base64url(signature)}`;
}

async function getAccessToken(): Promise<string> {
  if (cachedAccessToken && Date.now() < cachedAccessToken.expiresAt - 60_000) {
    return cachedAccessToken.token;
  }

  const sa = getServiceAccount();
  const jwt = await createSignedJwt(sa);

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${jwt}`,
  });

  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`OAuth2 token exchange failed (${res.status}): ${txt}`);
  }

  const data = await res.json();
  cachedAccessToken = {
    token: data.access_token,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
  };
  return cachedAccessToken.token;
}

// ---------- FCM HTTP v1 send ----------

async function sendFcm(token: string, title: string, body: string, deepLink: string, payload: Record<string, unknown>) {
  const sa = getServiceAccount();
  const accessToken = await getAccessToken();

  // Convert all payload values to strings (FCM data requires string values)
  const stringPayload: Record<string, string> = {};
  for (const [k, v] of Object.entries(payload)) {
    stringPayload[k] = typeof v === 'string' ? v : JSON.stringify(v);
  }
  stringPayload.deep_link = deepLink;
  stringPayload.title = title;
  stringPayload.body = body;

  const eventType = stringPayload.event_type || 'default';
  const isSos = eventType.startsWith('sos_');
  const isUrgent = isSos || eventType === 'notificacao_escalada';

  // TTL menor para notificações urgentes (SOS) — evita entrega defasada
  const ttlSeconds = isUrgent ? 300 : 86400; // 5min para SOS, 24h para normal

  // Vibração mais agressiva para SOS no Android/mobile
  const vibrate = isSos ? [300, 100, 300, 100, 500] : [200, 100, 200];
  const baseUrl = APP_BASE_URL ? APP_BASE_URL.replace(/\/$/, '') : '';
  const iconUrl = baseUrl ? baseUrl + '/pwa-192x192.png' : '/pwa-192x192.png';

  const response = await fetch(
    `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        message: {
          token,
          data: stringPayload,
          webpush: {
            headers: {
              Urgency: 'high',
              TTL: String(ttlSeconds),
            },
            notification: {
              title,
              body,
              icon: iconUrl,
              badge: iconUrl,
              tag: eventType,
              renotify: true,
              requireInteraction: isSos,
              vibrate,
            },
            fcm_options: { link: deepLink },
          },
        },
      }),
    },
  );

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    const errDetails = (result as any)?.error;
    const errorCode = errDetails?.status ?? errDetails?.code ?? response.status;
    const errorMsg = errDetails?.message ?? JSON.stringify(errDetails ?? result);

    return {
      ok: false,
      status: response.status,
      messageId: null,
      error: `${errorCode}: ${errorMsg}`,
      raw: result,
    };
  }

  return {
    ok: true,
    status: response.status,
    messageId: (result as any)?.name ?? null,
    error: null,
    raw: result,
  };
}

async function resolveRecipientUserIds(serviceClient: ReturnType<typeof createClient>, item: OutboxItem) {
  const userIdSet = new Set<string>();

  if (item.recipient_user_ids?.length) {
    item.recipient_user_ids.forEach((id) => userIdSet.add(id));
  }

  // Assistidas só recebem push de vencimento de medida protetiva e notificações manuais.
  // Para eventos SOS, visita, etc. o assistida_id é mantido apenas como metadado
  // de referência, sem resolver como destinatário.
  // Eventos *_admin são destinados apenas a master/coordenador/admin; não resolvem a assistida.
  if (item.assistida_id && (item.event_type?.endsWith('_assistida') || item.event_type === 'notificacao_manual' || item.event_type?.startsWith('sos_patrulha'))) {
    const { data: assistida } = await serviceClient
      .from('assistidas')
      .select('usuario_id')
      .eq('id', item.assistida_id)
      .maybeSingle();

    if (assistida?.usuario_id) {
      userIdSet.add(assistida.usuario_id);
    }
  }

  if (item.recipient_profiles?.length) {
    let query = serviceClient
      .from('usuarios')
      .select('id')
      .in('tipo', item.recipient_profiles)
      .eq('ativo', true);

    if (item.cidade_id) {
      query = query.eq('cidade_id', item.cidade_id);
    }

    const { data: users } = await query;
    (users || []).forEach((u) => userIdSet.add(u.id));
  }

  // Safeguard: para eventos SOS destinados a operadores/admin, garantir
  // que a assistida não receba por acidente (ex: token residual/stale).
  if (item.assistida_id && item.event_type?.startsWith('sos_') && !item.event_type?.startsWith('sos_patrulha')) {
    const { data: assistida } = await serviceClient
      .from('assistidas')
      .select('usuario_id')
      .eq('id', item.assistida_id)
      .maybeSingle();

    if (assistida?.usuario_id) {
      userIdSet.delete(assistida.usuario_id);
    }
  }

  return Array.from(userIdSet);
}

async function appendDeliveryLog(
  serviceClient: ReturnType<typeof createClient>,
  outboxId: string,
  status: 'sent' | 'failed' | 'skipped',
  attempt: number,
  options: {
    userId?: string;
    deviceTokenId?: string;
    providerMessageId?: string | null;
    errorMessage?: string | null;
  } = {},
) {
  await serviceClient.from('push_notification_delivery_logs').insert({
    outbox_id: outboxId,
    usuario_id: options.userId ?? null,
    device_token_id: options.deviceTokenId ?? null,
    provider: 'fcm',
    provider_message_id: options.providerMessageId ?? null,
    attempt,
    status,
    error_message: options.errorMessage ?? null,
  });
}

async function processOutboxItem(serviceClient: ReturnType<typeof createClient>, item: OutboxItem) {
  const deepLink = createDeepLink(item.deep_link);
  const payload = { ...(item.payload ?? {}), event_type: item.event_type };
  const currentAttempt = item.attempts + 1;

  const userIds = await resolveRecipientUserIds(serviceClient, item);

  if (!userIds.length) {
    await appendDeliveryLog(serviceClient, item.id, 'skipped', currentAttempt, {
      errorMessage: 'Nenhum destinatário elegível encontrado',
    });

    await serviceClient
      .from('push_notification_outbox')
      .update({
        status: 'sent',
        attempts: currentAttempt,
        sent_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', item.id);

    return { sentCount: 0, failedCount: 0 };
  }

  const { data: tokens } = await serviceClient
    .from('push_device_tokens')
    .select('id, usuario_id, fcm_token')
    .eq('ativo', true)
    .in('usuario_id', userIds)
    .order('last_seen_at', { ascending: false });

  // Deduplica apenas por fcm_token (mesmo token renovado pode existir mais de uma vez).
  // NÃO limita a 1 token por user — permite push em múltiplos dispositivos do mesmo usuário.
  const uniqueTokens = new Map<string, DeviceToken>();
  (tokens || []).forEach((tokenRow) => {
    if (!uniqueTokens.has(tokenRow.fcm_token)) {
      uniqueTokens.set(tokenRow.fcm_token, tokenRow as DeviceToken);
    }
  });

  if (!uniqueTokens.size) {
    await appendDeliveryLog(serviceClient, item.id, 'failed', currentAttempt, {
      errorMessage: 'Sem tokens ativos para os destinatários',
    });

    const shouldRetry = currentAttempt < item.max_attempts;
    await serviceClient
      .from('push_notification_outbox')
      .update({
        status: shouldRetry ? 'retry' : 'failed',
        attempts: currentAttempt,
        last_error: 'Sem tokens ativos para os destinatários',
        next_retry_at: shouldRetry
          ? new Date(Date.now() + getBackoffMinutes(currentAttempt) * 60_000).toISOString()
          : new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', item.id);

    return { sentCount: 0, failedCount: 1 };
  }

  let sentCount = 0;
  let failedCount = 0;
  let lastError: string | null = null;

  for (const tokenRow of uniqueTokens.values()) {
    const result = await sendFcm(tokenRow.fcm_token, item.titulo, item.mensagem, deepLink, payload);

    if (result.ok) {
      sentCount += 1;
      await appendDeliveryLog(serviceClient, item.id, 'sent', currentAttempt, {
        userId: tokenRow.usuario_id,
        deviceTokenId: tokenRow.id,
        providerMessageId: result.messageId,
      });
      continue;
    }

    failedCount += 1;
    lastError = String(result.error ?? 'Falha desconhecida no envio FCM');

    await appendDeliveryLog(serviceClient, item.id, 'failed', currentAttempt, {
      userId: tokenRow.usuario_id,
      deviceTokenId: tokenRow.id,
      errorMessage: `${result.status}: ${lastError}`,
    });

    if (
      lastError.includes('NOT_FOUND') ||
      lastError.includes('UNREGISTERED') ||
      lastError.includes('INVALID_ARGUMENT') ||
      lastError.includes('NotRegistered') ||
      lastError.includes('InvalidRegistration') ||
      lastError.includes('registration-token-not-registered')
    ) {
      await serviceClient
        .from('push_device_tokens')
        .update({
          ativo: false,
          revoked_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', tokenRow.id);
    }
  }

  const shouldRetry = failedCount > 0 && currentAttempt < item.max_attempts;
  const finalStatus = failedCount === 0 ? 'sent' : (shouldRetry ? 'retry' : 'failed');

  await serviceClient
    .from('push_notification_outbox')
    .update({
      status: finalStatus,
      attempts: currentAttempt,
      sent_at: failedCount === 0 ? new Date().toISOString() : null,
      last_error: failedCount === 0 ? null : lastError,
      next_retry_at: shouldRetry
        ? new Date(Date.now() + getBackoffMinutes(currentAttempt) * 60_000).toISOString()
        : new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', item.id);

  return { sentCount, failedCount };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
    return new Response(JSON.stringify({ error: 'Supabase env ausente na Edge Function' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (!FCM_SERVICE_ACCOUNT_JSON) {
    return new Response(JSON.stringify({ error: 'FCM_SERVICE_ACCOUNT_JSON ausente' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: {
      headers: {
        Authorization: req.headers.get('Authorization') ?? '',
      },
    },
  });

  const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  const cronSecretHeader = req.headers.get('x-cron-secret') ?? '';
  const authHeader = req.headers.get('authorization') ?? '';
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const apiKeyHeader = req.headers.get('apikey') ?? '';

  let isAuthorized = false;
  if (
    (PUSH_DISPATCHER_CRON_SECRET && cronSecretHeader === PUSH_DISPATCHER_CRON_SECRET) ||
    (SUPABASE_SERVICE_ROLE_KEY && (bearerToken === SUPABASE_SERVICE_ROLE_KEY || apiKeyHeader === SUPABASE_SERVICE_ROLE_KEY))
  ) {
    isAuthorized = true;
  } else {
    const {
      data: { user },
    } = await userClient.auth.getUser();

    if (user) {
      isAuthorized = true;
    }
  }

  if (!isAuthorized) {
    return new Response(JSON.stringify({ error: 'Não autenticado' }), {
      status: 401,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const body = await req.json().catch(() => ({} as Record<string, unknown>));
  const requestedId = typeof body.notificationId === 'string' ? body.notificationId : null;
  const limit = Number.isFinite(body.limit) ? Math.max(1, Math.min(100, Number(body.limit))) : 25;
  const runSchedulers = Boolean(body.runSchedulers);

  if (runSchedulers) {
    await serviceClient.rpc('enqueue_medida_expiration_notifications', { p_ref_date: new Date().toISOString().slice(0, 10) });
    await serviceClient.rpc('enqueue_visit_reminder_notifications', { p_now: new Date().toISOString() });
  }

  let items: OutboxItem[] = [];

  if (requestedId) {
    // Busca específica por ID (não precisa de claim atômico)
    const { data, error: fetchError } = await serviceClient
      .from('push_notification_outbox')
      .select('id, event_type, titulo, mensagem, prioridade, cidade_id, assistida_id, recipient_profiles, recipient_user_ids, deep_link, payload, attempts, max_attempts')
      .eq('id', requestedId)
      .in('status', ['pending', 'retry'])
      .limit(1);

    if (fetchError) {
      return new Response(JSON.stringify({ error: fetchError.message }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    items = (data || []) as OutboxItem[];

    if (items.length) {
      await serviceClient
        .from('push_notification_outbox')
        .update({ status: 'processing', updated_at: new Date().toISOString() })
        .eq('id', requestedId);
    }
  } else {
    // Claim atômico: SELECT ... FOR UPDATE SKIP LOCKED + UPDATE em uma só transação
    // Evita que chamadas simultâneas (trigger, cron, client) processem o mesmo item
    const { data, error: claimError } = await serviceClient.rpc('claim_push_outbox_items', {
      p_limit: limit,
    });

    if (claimError) {
      return new Response(JSON.stringify({ error: claimError.message }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    items = (data || []) as OutboxItem[];
  }

  if (!items.length) {
    return new Response(JSON.stringify({ processed: 0, sent: 0, failed: 0 }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  let totalSent = 0;
  let totalFailed = 0;

  for (const item of items) {
    const result = await processOutboxItem(serviceClient, item);
    totalSent += result.sentCount;
    totalFailed += result.failedCount;
  }

  return new Response(JSON.stringify({
    processed: items.length,
    sent: totalSent,
    failed: totalFailed,
  }), {
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
});
