import { getApps, initializeApp } from 'firebase/app';
import { getMessaging, getToken, isSupported, onMessage } from 'firebase/messaging';
import { supabase } from '../lib/supabase';

// Debounce helper for push dispatch to avoid flooding
let pushDispatchTimeout: ReturnType<typeof setTimeout> | null = null;
const PUSH_DISPATCH_DEBOUNCE_MS = 500;
let pushDispatchBackoffUntil = 0;
import type { UserProfile } from '../types';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined;
const LOCAL_STORAGE_PUSH_TOKEN_KEY = 'pmp.push.fcmToken';

function hasFirebaseConfig() {
  return Boolean(
    firebaseConfig.apiKey &&
    firebaseConfig.projectId &&
    firebaseConfig.appId &&
    firebaseConfig.messagingSenderId &&
    vapidKey
  );
}

function detectPlatform(): 'web' | 'web_mobile' | 'android' | 'ios' | 'pwa' {
  const ua = navigator.userAgent.toLowerCase();
  const isStandalone = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone;

  if (isStandalone) return 'pwa';
  if (ua.includes('android')) return 'android';
  if (ua.includes('iphone') || ua.includes('ipad') || ua.includes('ipod')) return 'ios';
  if (ua.includes('mobile')) return 'web_mobile';
  return 'web';
}

async function getSwRegistration() {
  if (!('serviceWorker' in navigator)) return null;

  try {
    // Usar o SW já registrado pelo PWA (Workbox) que inclui Firebase push handler
    const registration = await navigator.serviceWorker.ready;
    return registration;
  } catch (err) {
    console.error('[Push] Falha ao obter SW registration:', err);
    return null;
  }
}

let foregroundListenerRegistered = false;

function registerForegroundListener() {
  if (foregroundListenerRegistered) return;
  foregroundListenerRegistered = true;

  const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
  const messaging = getMessaging(app);

  onMessage(messaging, (payload) => {
    const title = payload.notification?.title || payload.data?.title || 'Notificação';
    const body = payload.notification?.body || payload.data?.body || '';
    const eventType = payload.data?.event_type || 'default';
    const isSos = eventType.startsWith('sos_');

    if (Notification.permission === 'granted') {
      // Vibração para mobile quando em foreground (SOS = padrão mais urgente)
      if (isSos && navigator.vibrate) {
        navigator.vibrate([300, 100, 300, 100, 500]);
      }

      const notification = new Notification(title, {
        body,
        icon: '/pwa-192x192.png',
        tag: eventType,
        requireInteraction: isSos,
        data: payload.data,
      });

      notification.onclick = () => {
        const deepLink = payload.data?.deep_link || '/dashboard';
        window.location.href = deepLink;
      };
    }
  });
}

export async function registerPushForUser(profile: UserProfile | null) {
  if (!profile) return;
  if (!hasFirebaseConfig()) return;

  const supported = await isSupported().catch(() => false);
  if (!supported) return;

  const swRegistration = await getSwRegistration();
  if (!swRegistration) return;

  if (Notification.permission === 'default') {
    await Notification.requestPermission();
  }

  if (Notification.permission !== 'granted') {
    return;
  }

  const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
  const messaging = getMessaging(app);

  const token = await getToken(messaging, {
    vapidKey,
    serviceWorkerRegistration: swRegistration,
  });

  if (!token) return;

  const lastToken = localStorage.getItem(LOCAL_STORAGE_PUSH_TOKEN_KEY);
  const isSameToken = lastToken === token;

  if (!isSameToken) {
    const { error } = await supabase.rpc('register_push_device', {
      p_fcm_token: token,
      p_device_platform: detectPlatform(),
      p_device_name: navigator.platform,
      p_user_agent: navigator.userAgent,
    });

    if (error) {
      console.error('[Push] Falha ao registrar token:', error);
      return;
    }

    localStorage.setItem(LOCAL_STORAGE_PUSH_TOKEN_KEY, token);
  }

  registerForegroundListener();
}

export async function revokeCurrentPushToken() {
  const token = localStorage.getItem(LOCAL_STORAGE_PUSH_TOKEN_KEY);
  if (!token) return;

  const { error } = await supabase.rpc('revoke_push_device', {
    p_fcm_token: token,
  });

  if (!error) {
    localStorage.removeItem(LOCAL_STORAGE_PUSH_TOKEN_KEY);
  }
}

export async function triggerPushDispatch(runSchedulers = false) {
  if (Date.now() < pushDispatchBackoffUntil) {
    return;
  }
  // Debounced push dispatch to prevent multiple rapid calls
  if (pushDispatchTimeout) clearTimeout(pushDispatchTimeout);
  pushDispatchTimeout = setTimeout(async () => {
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user) {
      pushDispatchTimeout = null;
      return;
    }

    try {
      const { error } = await supabase.functions.invoke('push-dispatcher', {
        body: {
          runSchedulers,
          limit: 30,
        },
      });

      if (error) {
        const status =
          (error as { context?: { status?: number }; status?: number }).context?.status
          ?? (error as { context?: { status?: number }; status?: number }).status;
        if (status === 401 || status === 403) {
          pushDispatchTimeout = null;
          return;
        }
        if (status === 500 || status === 502 || status === 503 || status === 504) {
          pushDispatchBackoffUntil = Date.now() + 120000;
          pushDispatchTimeout = null;
          return;
        }
        console.error('[Push] Falha ao processar fila:', error);
      }
    } catch {
      pushDispatchBackoffUntil = Date.now() + 120000;
      pushDispatchTimeout = null;
      return;
    }

    pushDispatchTimeout = null;
  }, PUSH_DISPATCH_DEBOUNCE_MS);
}

/**
 * Verificação de "catch-up" para Android/mobile.
 * Quando o app volta ao foco, dispara o push-dispatcher para
 * garantir que notificações pendentes sejam processadas.
 * Também mostra notificações locais para SOS ativos que possam ter sido perdidos.
 */
let catchupRegistered = false;

export function registerPushCatchup() {
  if (catchupRegistered) return;
  catchupRegistered = true;

  // Ao voltar ao foco (tab ou app), disparar push-dispatcher
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      // Pequeno delay para esperar a rede se estabilizar após resume
      setTimeout(() => {
        triggerPushDispatch().catch(() => { });
      }, 1500);
    }
  });

  // Para mobile: evento de "online" também tenta catch-up
  window.addEventListener('online', () => {
    setTimeout(() => {
      triggerPushDispatch().catch(() => { });
    }, 2000);
  });
}

export async function sendVisitNotification(assistidaId: string, titulo: string, mensagem: string) {
  // Buscar o usuario_id da assistida específica para enviar apenas para ela
  const { data: assistidaData } = await supabase
    .from('assistidas')
    .select('usuario_id, cidade_id')
    .eq('id', assistidaId)
    .maybeSingle();

  const recipientUserIds = assistidaData?.usuario_id ? [assistidaData.usuario_id] : null;
  const cidadeId = assistidaData?.cidade_id || null;

  const { error } = await supabase.rpc('queue_push_notification', {
    p_event_type: 'visita_agendada',
    p_titulo: titulo,
    p_mensagem: mensagem,
    p_cidade_id: cidadeId,
    p_assistida_id: assistidaId,
    p_recipient_profiles: null,
    p_recipient_user_ids: recipientUserIds,
    p_deep_link: '/minhas-visitas',
    p_payload: {},
    p_prioridade: 'normal',
    p_scheduled_for: new Date().toISOString(),
    p_idempotency_key: `visita_agendada_${Date.now()}`
  });

  if (error) {
    console.error('[Push] Falha ao enfileirar notificação de visita:', error);
  }
}
