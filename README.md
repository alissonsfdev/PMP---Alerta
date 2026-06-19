# Patrulha Alerta

## Push Notifications Multiplataforma (FCM)

O projeto agora possui fila de notificações com retry/log/deduplicação, disparos automáticos por evento (SOS/visita/medida), registro de tokens por dispositivo e suporte a deep link para Web, Web Mobile, Android, iOS e PWA instalado.

### 1) Aplicar migration

Execute no Supabase a migration:

- `supabase/migrations/20260302_push_notifications_multiplatform.sql`

### 2) Deploy da Edge Function

Deploy:

- `supabase/functions/push-dispatcher`

### 3) Variáveis de ambiente (Frontend)

Adicione no `.env`:

- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN`
- `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_STORAGE_BUCKET`
- `VITE_FIREBASE_MESSAGING_SENDER_ID`
- `VITE_FIREBASE_APP_ID`
- `VITE_FIREBASE_VAPID_KEY`

### 4) Secrets da Edge Function

Configure no Supabase (Edge Functions):

- `FCM_SERVER_KEY` (Server key do Firebase Cloud Messaging)
- `APP_BASE_URL` (ex.: `https://app.seudominio.com`)

### 5) Processamento contínuo

Para operação 24/7 (sem depender de cliente online), configure um agendamento no Supabase para chamar a função `push-dispatcher` a cada 1 minuto com `runSchedulers=true`.

Esse processamento cobre:

- vencimento de medida (10 dias antes e no dia);
- lembrete de visita (configurável, 60 min por padrão);
- retries e reenvios pendentes da fila.

### 6) Painel de reenvio manual

Na tela de notificações existe a seção **Falhas de Push (Reenvio Manual)**, que consome:

- `list_push_failures`
- `request_push_resend`

Após reenvio, a função `push-dispatcher` é executada automaticamente.
