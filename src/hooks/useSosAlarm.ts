import { useEffect, useRef, useCallback, useState } from 'react';
import { supabase } from '../lib/supabase';
import useAuthStore from '../store/authStore';

const MUTE_KEY = 'pmp.sos.sireneMuted';

/**
 * Hook global que monitora alertas SOS via realtime e toca som de sirene
 * quando chega um novo alerta ativo. Deve ser montado no Layout para
 * funcionar em todas as páginas de master/coordenador/admin.
 */
export function useSosAlarm() {
    const { profile, selectedCityId, isMaster } = useAuthStore();

    const [muted, setMuted] = useState(() => {
        return localStorage.getItem(MUTE_KEY) === 'true';
    });

    const audioCtxRef = useRef<AudioContext | null>(null);
    const bufferRef = useRef<AudioBuffer | null>(null);
    const prevAtivosRef = useRef<number>(-1);
    const sourceRef = useRef<AudioBufferSourceNode | null>(null);

    // Persistir estado mute
    useEffect(() => {
        localStorage.setItem(MUTE_KEY, String(muted));
    }, [muted]);

    // Inicializar Web Audio (sirene)
    useEffect(() => {
        const isAdmin = profile && ['master', 'coordenador', 'admin'].includes(profile.tipo);
        if (!isAdmin) return;

        const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
        const sampleRate = audioCtx.sampleRate;
        const duration = 3; // 3 segundos
        const buffer = audioCtx.createBuffer(1, sampleRate * duration, sampleRate);
        const data = buffer.getChannelData(0);

        for (let i = 0; i < data.length; i++) {
            const t = i / sampleRate;
            // Som de sirene: oscilação entre 600Hz e 1200Hz
            const freq = 600 + 600 * Math.sin(2 * Math.PI * 1.5 * t);
            data[i] = 0.3 * Math.sin(2 * Math.PI * freq * t);
        }

        audioCtxRef.current = audioCtx;
        bufferRef.current = buffer;

        return () => {
            audioCtx.close();
            audioCtxRef.current = null;
            bufferRef.current = null;
        };
    }, [profile?.tipo]);

    const playSirene = useCallback(() => {
        try {
            const audioCtx = audioCtxRef.current;
            const buffer = bufferRef.current;
            if (!audioCtx || !buffer) return;

            if (audioCtx.state === 'suspended') audioCtx.resume();

            // Parar sirene anterior se ainda estiver tocando
            if (sourceRef.current) {
                try { sourceRef.current.stop(); } catch { /* ignore */ }
            }

            const source = audioCtx.createBufferSource();
            source.buffer = buffer;
            source.connect(audioCtx.destination);
            source.start();
            sourceRef.current = source;
        } catch (err) {
            console.error('[SOS Alarm] Erro ao tocar sirene:', err);
        }
    }, []);

    // Assinar realtime e verificar novos alertas ativos
    useEffect(() => {
        const isAdmin = profile && ['master', 'coordenador', 'admin'].includes(profile.tipo);
        if (!isAdmin) return;

        const targetCityId = isMaster() ? selectedCityId || profile?.cidade_id : profile?.cidade_id;

        let cancelled = false;

        const checkAtivos = async () => {
            let query = supabase
                .from('alertas_sos')
                .select('id', { count: 'exact', head: true })
                .in('status', ['ativo', 'confirmado', 'em_deslocamento', 'no_local']);

            if (targetCityId) {
                query = query.eq('cidade_id', targetCityId);
            }

            const { count } = await query;
            if (cancelled) return;

            const newAtivos = count ?? 0;

            if (prevAtivosRef.current >= 0 && newAtivos > prevAtivosRef.current && !muted) {
                playSirene();
            }

            prevAtivosRef.current = newAtivos;
        };

        // Check inicial
        checkAtivos();

        // Realtime subscription
        const channel = supabase
            .channel('sos_alarm_global')
            .on(
                'postgres_changes',
                {
                    event: '*',
                    schema: 'public',
                    table: 'alertas_sos',
                },
                () => {
                    checkAtivos();
                }
            )
            .subscribe();

        return () => {
            cancelled = true;
            supabase.removeChannel(channel);
        };
    }, [profile, selectedCityId, muted, playSirene, isMaster]);

    const toggleMute = useCallback(() => {
        setMuted((prev) => !prev);
    }, []);

    return { muted, toggleMute, playSirene };
}
