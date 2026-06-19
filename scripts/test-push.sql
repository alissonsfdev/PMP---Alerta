INSERT INTO push_notification_outbox (
  event_type, titulo, mensagem, prioridade,
  cidade_id, assistida_id, recipient_profiles, recipient_user_ids,
  deep_link, payload, idempotency_key,
  status, scheduled_for, next_retry_at
) VALUES (
  'teste_sistema',
  'Teste FCM v1',
  'Notificação de teste do sistema push via FCM HTTP v1.',
  'normal',
  NULL, NULL, ARRAY['master','coordenador','admin'], NULL,
  '/dashboard', '{}'::jsonb, 'teste-fcm-v1-20260302',
  'pending', NOW(), NOW()
)
ON CONFLICT (idempotency_key) DO NOTHING;
