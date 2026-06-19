/* ── Push Notification Handler ──

   Carregado pelo Service Worker via importScripts.

   ============================================================

   Handler ÚNICO usando self.addEventListener('push').

   NÃO inicializa firebase.messaging() no SW para evitar que

   o Firebase SDK registre seu próprio push handler e duplique

   notificações. O firebase.initializeApp() é mantido apenas

   para compatibilidade com getToken() no main thread.

   ============================================================ */



// Inicializa Firebase app (necessário para getToken no main thread reconhecer o app)

firebase.initializeApp({

  apiKey: 'AIzaSyDvNVLY1srbkD1zC46Esg97Ruagw1163To',

  authDomain: 'patrulhamaria-da-penha.firebaseapp.com',

  projectId: 'patrulhamaria-da-penha',

  storageBucket: 'patrulhamaria-da-penha.firebasestorage.app',

  messagingSenderId: '443682504111',

  appId: '1:443682504111:web:bc1a93fd507a03af4b835a',

});



// ╔══════════════════════════════════════════════════════════╗

// ║  NÃO chamar firebase.messaging() aqui!                  ║

// ║  Isso registra um push handler interno do Firebase que   ║

// ║  duplica/triplica as notificações.                       ║

// ╚══════════════════════════════════════════════════════════╝



// ── Handler ÚNICO de push ──

self.addEventListener('push', function (event) {

  if (!event.data) return;



  let rawPayload;

  try {

    rawPayload = event.data.json();

  } catch (e) {

    return;

  }



  // FCM wraps o payload de diferentes formas. Extrair title/body/data:

  const notification = rawPayload.notification || {};

  const data = rawPayload.data || {};



  const title = notification.title || data.title || 'Notificação';

  const body = notification.body || data.body || '';

  const deepLink = data.deep_link || data.url || '/dashboard';

  const eventType = data.event_type || 'default';

  const isSos = eventType.startsWith('sos_');



  // Usar o MESMO tag do webpush.notification (eventType sem prefix)

  // para que não haja duplicatas caso o browser mostre via webpush.notification

  const showPromise = self.registration.showNotification(title, {

    body,

    icon: '/pwa-192x192.png',

    badge: '/pwa-192x192.png',

    data: { deepLink },

    renotify: true,

    requireInteraction: isSos,

    tag: eventType,

    vibrate: isSos ? [300, 100, 300, 100, 500] : [200, 100, 200],

  });



  event.waitUntil(showPromise);

});



// ── Handler de clique na notificação ──

self.addEventListener('notificationclick', function (event) {

  event.notification.close();



  const data = event.notification?.data || {};

  const fcmData = data.FCM_MSG?.data || {};

  const targetUrl =

    data.deepLink ||

    fcmData.deep_link ||

    data.FCM_MSG?.fcmOptions?.link ||

    '/dashboard';



  // URLs externas (Maps, google.navigation:, etc) → abrir direto sem tocar no PWA

  var isExternal = targetUrl.startsWith('http') && targetUrl.indexOf('google.com/maps') !== -1;

  var isNavScheme = targetUrl.startsWith('google.navigation:') || targetUrl.startsWith('geo:');



  if (isExternal || isNavScheme) {

    event.waitUntil(

      clients.openWindow ? clients.openWindow(targetUrl) : Promise.resolve()

    );

    return;

  }



  event.waitUntil(

    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (windowClients) {

      for (var i = 0; i < windowClients.length; i++) {

        var client = windowClients[i];

        if ('focus' in client) {

          client.navigate(targetUrl);

          return client.focus();

        }

      }

      if (clients.openWindow) {

        return clients.openWindow(targetUrl);

      }

      return undefined;

    })

  );

});

