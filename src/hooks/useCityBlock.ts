import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import useAuthStore from '../store/authStore';

/**
 * Hook que verifica se a cidade selecionada está bloqueada para inserções.
 * Retorna { isCityBlocked, blockMessage, checkBlock }.
 */
export function useCityBlock() {
  const { profile, selectedCityId, isMaster } = useAuthStore();
  const [isCityBlocked, setIsCityBlocked] = useState(false);
  const [blockMessage, setBlockMessage] = useState('');

  const targetCityId = isMaster()
    ? (selectedCityId || profile?.cidade_id)
    : profile?.cidade_id;

  const fetchBlockStatus = useCallback(async () => {
    if (!targetCityId) {
      setIsCityBlocked(false);
      return;
    }
    try {
      const { data } = await supabase
        .from('cidades')
        .select('bloqueada, nome')
        .eq('id', targetCityId)
        .maybeSingle();

      if (data?.bloqueada) {
        setIsCityBlocked(true);
        setBlockMessage(`A cidade "${data.nome}" está bloqueada para inserções de dados pelo administrador Master.`);
      } else {
        setIsCityBlocked(false);
        setBlockMessage('');
      }
    } catch {
      setIsCityBlocked(false);
    }
  }, [targetCityId]);

  useEffect(() => {
    fetchBlockStatus();
  }, [fetchBlockStatus]);

  /**
   * Verifica bloqueio e mostra alert se bloqueada. Retorna true se bloqueada.
   */
  const checkBlock = useCallback((): boolean => {
    if (isCityBlocked) {
      alert(blockMessage || 'Esta cidade está bloqueada para inserções de dados.');
      return true;
    }
    return false;
  }, [isCityBlocked, blockMessage]);

  return { isCityBlocked, blockMessage, checkBlock, refetch: fetchBlockStatus };
}
