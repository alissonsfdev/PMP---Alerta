import { supabase } from '../lib/supabase';

export interface PushFailureItem {
  id: string;
  event_type: string;
  titulo: string;
  mensagem: string;
  status: 'failed' | 'retry';
  attempts: number;
  max_attempts: number;
  last_error: string | null;
  cidade_id: string | null;
  assistida_id: string | null;
  deep_link: string | null;
  created_at: string;
  updated_at: string;
}

export async function fetchPushFailures(limit = 50) {
  const { data, error } = await supabase.rpc('list_push_failures', { p_limit: limit });
  if (error) throw error;
  return (data || []) as PushFailureItem[];
}

export async function requestPushResend(outboxId: string) {
  const { data, error } = await supabase.rpc('request_push_resend', { p_outbox_id: outboxId });
  if (error) throw error;
  return Boolean(data);
}
