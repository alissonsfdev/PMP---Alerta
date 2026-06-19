import { useState, useEffect, useRef, useCallback } from 'react';
import { AlertTriangle, Shield, Loader, CheckCircle } from 'lucide-react';
import useAuthStore from '../store/authStore';
import { supabase } from '../lib/supabase';
import { triggerPushDispatch } from '../services/pushNotificationService';

export default function PostoFixoSosPage() {
    const { profile } = useAuthStore();
    const [postoFixo, setPostoFixo] = useState<any>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [isTriggering, setIsTriggering] = useState(false);
    const [sosSent, setSosSent] = useState(false);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);
    const [holdProgress, setHoldProgress] = useState(0);
    const holdTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const holdStartRef = useRef<number>(0);
    const HOLD_DURATION_MS = 2000;

    // Load posto fixo data
    useEffect(() => {
        const loadPostoFixo = async () => {
            if (!profile?.id) return;
            try {
                const { data, error } = await supabase
                    .from('postos_fixos')
                    .select('*')
                    .eq('usuario_id', profile.id)
                    .maybeSingle();

                if (error) throw error;
                setPostoFixo(data);
            } catch (e: any) {
                setErrorMsg('Erro ao carregar dados do posto fixo.');
            } finally {
                setIsLoading(false);
            }
        };
        loadPostoFixo();
    }, [profile?.id]);

    // Check for active SOS on mount
    useEffect(() => {
        if (!postoFixo) return;

        const checkActiveSos = async () => {
            const { data } = await supabase
                .from('alertas_sos_postos')
                .select('id, status')
                .eq('posto_fixo_id', postoFixo.id)
                .in('status', ['ativo', 'confirmado', 'em_deslocamento', 'no_local'])
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

            if (data) {
                setSosSent(true);
            }
        };

        checkActiveSos();

        // Listen for SOS updates (finalization)
        const channel = supabase.channel(`posto_fixo_sos_${postoFixo.id}`)
            .on(
                'postgres_changes',
                {
                    event: 'UPDATE',
                    schema: 'public',
                    table: 'alertas_sos_postos',
                    filter: `posto_fixo_id=eq.${postoFixo.id}`
                },
                (payload) => {
                    const finishedStatuses = ['finalizado', 'cancelado'];
                    if (finishedStatuses.includes(payload.new.status)) {
                        setSosSent(false);
                    }
                }
            )
            .subscribe();

        return () => {
            supabase.removeChannel(channel);
        };
    }, [postoFixo]);

    const handleSOS = async () => {
        if (!postoFixo || !profile?.cidade_id) return;

        setIsTriggering(true);
        setErrorMsg(null);

        try {
            // Check for existing active SOS
            const { data: activeSos } = await supabase
                .from('alertas_sos_postos')
                .select('id')
                .eq('posto_fixo_id', postoFixo.id)
                .in('status', ['ativo', 'confirmado', 'em_deslocamento', 'no_local'])
                .maybeSingle();

            if (activeSos) {
                setSosSent(true);
                setIsTriggering(false);
                return;
            }

            const { error } = await supabase.from('alertas_sos_postos').insert([{
                posto_fixo_id: postoFixo.id,
                cidade_id: profile.cidade_id,
                status: 'ativo'
            }]);

            if (error) throw error;

            triggerPushDispatch();
            setSosSent(true);
        } catch (e: any) {
            setErrorMsg('Falha ao acionar SOS: ' + (e.message || 'erro desconhecido'));
        } finally {
            setIsTriggering(false);
        }
    };

    if (isLoading) {
        return (
            <>
                <div className="header">
                    <h1 className="header-title">Emergência SOS</h1>
                </div>
                <div className="page-content" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '60vh' }}>
                    <div className="spinner" style={{ width: 48, height: 48 }} />
                </div>
            </>
        );
    }

    if (!postoFixo) {
        return (
            <>
                <div className="header">
                    <h1 className="header-title">Emergência SOS</h1>
                </div>
                <div className="page-content">
                    <div className="card" style={{ textAlign: 'center', padding: '2rem' }}>
                        <AlertTriangle size={48} style={{ color: 'var(--warning-color)', margin: '0 auto 1rem' }} />
                        <p>Posto fixo não encontrado. Contacte o coordenador.</p>
                    </div>
                </div>
            </>
        );
    }

    const tipoLabels: Record<string, string> = {
        escola: 'Escola',
        hospital: 'Hospital',
        posto_saude: 'Posto de Saúde',
        predio_publico: 'Prédio Público',
    };

    return (
        <>
            <div className="header">
                <h1 className="header-title">Emergência SOS</h1>
            </div>

            <div className="page-content" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2rem', padding: '2rem' }}>
                {/* Posto Info */}
                <div className="card" style={{ width: '100%', maxWidth: 480 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '0.5rem' }}>
                        <div className="stat-icon blue">
                            <Shield size={22} />
                        </div>
                        <div>
                            <h3 style={{ margin: 0 }}>{postoFixo.nome}</h3>
                            <span className="text-muted text-sm">{tipoLabels[postoFixo.tipo] || postoFixo.tipo}</span>
                        </div>
                    </div>
                </div>

                {errorMsg && (
                    <div className="badge badge-danger" style={{ padding: '1rem', fontSize: '1rem', maxWidth: 480, width: '100%' }}>
                        <AlertTriangle size={18} />
                        {errorMsg}
                    </div>
                )}

                {sosSent ? (
                    <div className="card" style={{ width: '100%', maxWidth: 480, textAlign: 'center', padding: '2rem' }}>
                        <CheckCircle size={64} style={{ color: 'var(--success-color)', margin: '0 auto 1rem' }} />
                        <h2 style={{ color: 'var(--success-color)', marginBottom: '0.5rem' }}>SOS Enviado</h2>
                        <p className="text-muted">
                            Alerta recebido pela central. Uma equipe foi notificada e está a caminho.
                        </p>
                        <p className="text-muted text-sm" style={{ marginTop: '1rem' }}>
                            Mantenha a calma e aguarde no local.
                        </p>
                    </div>
                ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1.5rem', width: '100%', maxWidth: 480 }}>
                        <p className="text-muted" style={{ textAlign: 'center' }}>
                            Em caso de emergência, pressione o botão abaixo para acionar imediatamente a equipe de patrulha.
                        </p>

                        <button
                            className="btn btn-danger"
                            onPointerDown={() => {
                                if (isTriggering || sosSent) return;
                                holdStartRef.current = Date.now();
                                setHoldProgress(0);
                                holdTimerRef.current = setInterval(() => {
                                    const elapsed = Date.now() - holdStartRef.current;
                                    const pct = Math.min(elapsed / HOLD_DURATION_MS, 1);
                                    setHoldProgress(pct);
                                    if (pct >= 1) {
                                        if (holdTimerRef.current) clearInterval(holdTimerRef.current);
                                        holdTimerRef.current = null;
                                        handleSOS();
                                    }
                                }, 50);
                            }}
                            onPointerUp={() => {
                                if (holdTimerRef.current) { clearInterval(holdTimerRef.current); holdTimerRef.current = null; }
                                setHoldProgress(0);
                            }}
                            onPointerLeave={() => {
                                if (holdTimerRef.current) { clearInterval(holdTimerRef.current); holdTimerRef.current = null; }
                                setHoldProgress(0);
                            }}
                            disabled={isTriggering}
                            style={{
                                width: 200,
                                height: 200,
                                borderRadius: '50%',
                                fontSize: '1.25rem',
                                fontWeight: 700,
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '0.5rem',
                                boxShadow: '0 0 40px rgba(239, 68, 68, 0.4)',
                                position: 'relative',
                                overflow: 'hidden',
                            }}
                        >
                            {holdProgress > 0 && holdProgress < 1 && (
                                <svg viewBox="0 0 200 200" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', transform: 'rotate(-90deg)' }}>
                                    <circle cx="100" cy="100" r="96" fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="8"
                                        strokeDasharray={`${2 * Math.PI * 96}`}
                                        strokeDashoffset={`${2 * Math.PI * 96 * (1 - holdProgress)}`}
                                    />
                                </svg>
                            )}
                            {isTriggering ? (
                                <Loader size={40} className="spin" />
                            ) : (
                                <>
                                    <AlertTriangle size={40} />
                                    <span>SOS</span>
                                    {holdProgress === 0 && <span style={{ fontSize: '0.65rem', opacity: 0.7 }}>Segure 2s</span>}
                                </>
                            )}
                        </button>

                        <p className="text-muted text-sm" style={{ textAlign: 'center' }}>
                            Segure o botão por 2 segundos para acionar o alerta.
                        </p>
                    </div>
                )}


            </div>
        </>
    );
}
