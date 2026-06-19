INSERT INTO push_notification_outbox (
  event_type, titulo, mensagem, prioridade,
  cidade_id, assistida_id, recipient_profiles, recipient_user_ids,
  deep_link, payload, idempotency_key,
  status, scheduled_for, next_retry_at
) VALUES (
  'teste_sistema',
  'Teste FCM v1 - direto',
  'Notificação de teste direto para usuário com token registrado.',
  'normal',
  NULL, NULL, NULL, ARRAY['d475d33d-c407-484b-8eae-16916a33d1fb']::UUID[],
  '/dashboard', '{}'::jsonb, 'teste-fcm-v1-direto-20260302',
  'pending', NOW(), NOW()
);
