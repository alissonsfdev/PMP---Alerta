import { useState, useEffect, useRef } from 'react';
import { MapPin, Loader, Clock, Navigation2, Sparkles, Heart } from 'lucide-react';

const DAILY_MESSAGES = [
    "Você é mais forte do que imagina. Acredite em si mesma!",
    "Cada novo dia é uma nova chance para ser feliz.",
    "A sua paz interior é o seu maior tesouro.",
    "Não há tempestade que dure para sempre. Dias melhores estão chegando.",
    "Você merece todo o respeito, amor e segurança do mundo.",
    "Sua coragem inspira. Continue trilhando o seu caminho com força.",
    "Você não está sozinha. Sempre haverá apoio quando você precisar.",
    "Tudo vai ficar bem. Respire fundo e confie na sua jornada.",
    "Acredite no amor próprio, ele nos move montanhas."
];
import { supabase } from '../lib/supabase';
import useAuthStore from '../store/authStore';
import SunflowerButton from '../components/SunflowerButton';
import { startSosMovementTracking, stopSosMovementTracking } from '../services/sosTrackingService';
import { triggerPushDispatch } from '../services/pushNotificationService';

export default function AssistidaDashboardPage() {
    const { profile } = useAuthStore();
    const [isTriggering, setIsTriggering] = useState(false);
    const [sosSent, setSosSent] = useState(false);
    const [assistidaId, setAssistidaId] = useState<string | null>(null);
    const [isLoadingAssistida, setIsLoadingAssistida] = useState(true);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);
    const [pressProgress, setPressProgress] = useState(0);
    const pressStartTimeRef = useRef<number | null>(null);
    const animationRef = useRef<number | null>(null);
    const [dailyMessage, setDailyMessage] = useState("");

    // Temp location
    const [showTempModal, setShowTempModal] = useState(false);
    const [tempDuration, setTempDuration] = useState(1);
    const [isSavingTemp, setIsSavingTemp] = useState(false);
    const [tempActive, setTempActive] = useState(false);
    const [tempUntil, setTempUntil] = useState<string | null>(null);
    const [isLocating, setIsLocating] = useState(false);

    const HOLD_DURATION = 2000; // 2 seconds
    const CIRCLE_RADIUS = 110;
    const CIRCLE_CIRCUMFERENCE = 2 * Math.PI * CIRCLE_RADIUS;

    useEffect(() => {
        return () => {
            if (animationRef.current) cancelAnimationFrame(animationRef.current);
        };
    }, []);

    // Buscar o ID real da tabela "assistidas" vinculado a este "usuario_id"
    useEffect(() => {
        const fetchAssistidaProps = async () => {
            if (profile?.id) {
                setIsLoadingAssistida(true);
                setErrorMsg(null);
                console.log('[AssistidaDashboard] Buscando assistida para usuario_id:', profile.id);
                const { data, error } = await supabase
                    .from('assistidas')
                    .select('id, ativa')
                    .eq('usuario_id', profile.id)
                    .maybeSingle();

                console.log('[AssistidaDashboard] Resultado:', { data, error });

                if (error) {
                    console.error('[AssistidaDashboard] Erro ao buscar assistida:', error);
                    setErrorMsg('Erro ao carregar dados. Tente recarregar a página.');
                    setIsLoadingAssistida(false);
                    return;
                }

                if (data && data.ativa) {
                    setAssistidaId(data.id);
                } else if (data && !data.ativa) {
                    setErrorMsg('Sua medida protetiva consta como inativa. Procure a base da Patrulha.');
                } else {
                    setErrorMsg('Cadastro de assistida não localizado neste login.');
                    console.warn('[AssistidaDashboard] Nenhum cadastro encontrado para este usuario.');
                }
                setIsLoadingAssistida(false);
            }
        };
        fetchAssistidaProps();
    }, [profile?.id]);

    // Check if temp location is active
    useEffect(() => {
        const checkTemp = async () => {
            if (!assistidaId) return;
            const { data } = await supabase.from('assistidas').select('temp_latitude, temp_longitude, temp_location_until').eq('id', assistidaId).maybeSingle();
            if (data?.temp_location_until) {
                const until = new Date(data.temp_location_until);
                if (until > new Date()) {
                    setTempActive(true);
                    setTempUntil(until.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }));
                } else {
                    // Tempo expirou: limpar
                    setTempActive(false);
                    setTempUntil(null);
                    await supabase.from('assistidas').update({ temp_latitude: null, temp_longitude: null, temp_location_until: null }).eq('id', assistidaId);
                }
            }
        };
        checkTemp();
        const intv = setInterval(checkTemp, 30000);
        return () => clearInterval(intv);
    }, [assistidaId]);

    // Verificar se há um SOS em andamento e escutar quando ele é finalizado para liberar a tela
    useEffect(() => {
        if (!assistidaId) return;

        const checkActiveSos = async () => {
            const { data } = await supabase
                .from('alertas_sos')
                .select('id, status')
                .eq('assistida_id', assistidaId)
                .in('status', ['ativo', 'confirmado', 'em_deslocamento', 'no_local'])
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

            if (data) {
                setSosSent(true);
                setDailyMessage(DAILY_MESSAGES[Math.floor(Math.random() * DAILY_MESSAGES.length)]);

                // Retomar rastreamento se já tiver um SOS em curso
                if (data.status !== 'finalizado' && data.status !== 'cancelado') {
                    // Obter geolocalização atual para retomar
                    navigator.geolocation.getCurrentPosition((pos) => {
                        startSosMovementTracking(data.id, pos.coords.latitude, pos.coords.longitude);
                    });
                }
            } else {
                setSosSent(false);
                stopSosMovementTracking();
            }
        };

        checkActiveSos();

        // Re-verificar quando o app volta ao primeiro plano (PWA mobile pode manter
        // o state em memória mesmo após o usuário fechar/minimizar)
        const handleVisibility = () => {
            if (document.visibilityState === 'visible') {
                checkActiveSos();
            }
        };
        document.addEventListener('visibilitychange', handleVisibility);

        const channel = supabase.channel('assistida_sos_channel')
            .on(
                'postgres_changes',
                {
                    event: 'UPDATE',
                    schema: 'public',
                    table: 'alertas_sos',
                    filter: `assistida_id=eq.${assistidaId}`
                },
                (payload) => {
                    const finishedStatuses = ['finalizado', 'cancelado'];
                    if (finishedStatuses.includes(payload.new.status)) {
                        setSosSent(false);
                        stopSosMovementTracking();
                    }
                }
            )
            .subscribe();

        return () => {
            document.removeEventListener('visibilitychange', handleVisibility);
            supabase.removeChannel(channel);
            stopSosMovementTracking();
        };
    }, [assistidaId]);

    const handleSaveTempLocation = async () => {
        if (!assistidaId) return;
        setIsLocating(true);
        setIsSavingTemp(true);

        navigator.geolocation.getCurrentPosition(
            async (pos) => {
                const until = new Date();
                until.setHours(until.getHours() + tempDuration);

                const { error } = await supabase.from('assistidas').update({
                    temp_latitude: pos.coords.latitude,
                    temp_longitude: pos.coords.longitude,
                    temp_location_until: until.toISOString()
                }).eq('id', assistidaId);

                setIsLocating(false);
                setIsSavingTemp(false);

                if (!error) {
                    setTempActive(true);
                    setTempUntil(until.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }));
                    setShowTempModal(false);
                } else {
                    setErrorMsg('Erro ao definir localização temporária.');
                }
            },
            () => {
                setIsLocating(false);
                setIsSavingTemp(false);
                setErrorMsg('Não foi possível obter sua localização.');
            },
            { enableHighAccuracy: true }
        );
    };

    const handleCancelTempLocation = async () => {
        if (!assistidaId) return;
        await supabase.from('assistidas').update({ temp_latitude: null, temp_longitude: null, temp_location_until: null }).eq('id', assistidaId);
        setTempActive(false);
        setTempUntil(null);
    };

    const handleSOS = async () => {
        if (!assistidaId) return;

        setIsTriggering(true);

        // Bloqueio extra de concorrência: verifica no banco se já há um SOS ativo antes de obter a localização e inserir na base
        try {
            const { data: activeSos, error: checkError } = await supabase
                .from('alertas_sos')
                .select('id')
                .eq('assistida_id', assistidaId)
                .in('status', ['ativo', 'confirmado', 'em_deslocamento', 'no_local'])
                .maybeSingle();

            if (checkError) throw checkError;

            if (activeSos) {
                // Se houver um ativo, apenas mostramos a tela de "tudo ok" sem duplicar o acionamento
                setDailyMessage(DAILY_MESSAGES[Math.floor(Math.random() * DAILY_MESSAGES.length)]);
                setSosSent(true);
                setIsTriggering(false);
                return;
            }
        } catch (error: any) {
            console.error('Erro ao checar SOS ativo:', error);
            // Continua em caso de erro na checagem para não impedir um acionamento legítimo por falha de rede
        }

        if ('geolocation' in navigator) {
            navigator.geolocation.getCurrentPosition(
                async (position) => {
                    const lat = position.coords.latitude;
                    const lng = position.coords.longitude;

                    try {
                        const { data, error } = await supabase.from('alertas_sos').insert([{
                            assistida_id: assistidaId,
                            cidade_id: profile?.cidade_id,
                            latitude_inicial: lat,
                            longitude_inicial: lng,
                            latitude_atual: lat,
                            longitude_atual: lng,
                            fora_residencia: false,
                            status: 'ativo'
                        }]).select('id').single();

                        if (error) throw error;

                        // Iniciar o rastreamento de movimento após o acionamento
                        if (data?.id) {
                            startSosMovementTracking(data.id, lat, lng);
                            triggerPushDispatch();
                        }

                        setDailyMessage(DAILY_MESSAGES[Math.floor(Math.random() * DAILY_MESSAGES.length)]);
                        setSosSent(true);
                    } catch (error: any) {
                        setErrorMsg('Falha ao obter a mensagem: ' + error.message);
                    } finally {
                        setIsTriggering(false);
                    }
                },
                (geoError) => {
                    console.error('Erro de GPS', geoError);
                    setErrorMsg('Ative sua localização para receber sua mensagem!');
                    setIsTriggering(false);
                },
                { enableHighAccuracy: true }
            );
        } else {
            setErrorMsg('Geolocalização não suportada.');
            setIsTriggering(false);
        }
    };

    const startPress = (e: any) => {
        // e.preventDefault() removed to avoid passive listener issues. touch-action: none is used instead.
        if (e.button !== undefined && e.button !== 0) return;
        if (isTriggering || !assistidaId) {
            if (!assistidaId && !isLoadingAssistida) {
                console.warn('[AssistidaDashboard] Tentativa de acionamento sem ID de assistida ativa.');
            }
            return;
        }
        if (pressStartTimeRef.current !== null) return;

        if (animationRef.current) cancelAnimationFrame(animationRef.current);
        setErrorMsg(null);

        pressStartTimeRef.current = performance.now();

        const animate = (time: number) => {
            if (!pressStartTimeRef.current) return;
            const elapsed = time - pressStartTimeRef.current;
            const progress = Math.min((elapsed / HOLD_DURATION) * 100, 100);
            setPressProgress(progress);

            if (progress < 100) {
                animationRef.current = requestAnimationFrame(animate);
            } else {
                pressStartTimeRef.current = null;
                animationRef.current = null;
                setPressProgress(0);
                handleSOS();
            }
        };

        animationRef.current = requestAnimationFrame(animate);
    };

    const endPress = () => {
        pressStartTimeRef.current = null;
        if (animationRef.current) {
            cancelAnimationFrame(animationRef.current);
            animationRef.current = null;
        }
        setPressProgress(0);
    };

    return (
        <div className="fade-in">
            <div style={{ padding: '1rem 1rem 2rem 1rem', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '80vh', textAlign: 'center', position: 'relative' }}>
                {sosSent ? (
                    <div className="fade-in" style={{ background: 'var(--card-bg)', color: 'var(--text-color)', padding: '3rem 2rem', borderRadius: '32px', maxWidth: '400px', boxShadow: 'var(--shadow-lg)', width: '100%' }}>
                        <div style={{ width: '80px', height: '80px', borderRadius: '50%', background: 'linear-gradient(135deg, #FFD700 0%, #FF8C00 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 1.5rem', boxShadow: '0 4px 12px rgba(255, 140, 0, 0.3)' }}>
                            <Sparkles size={40} style={{ color: 'white' }} />
                        </div>
                        <h2 style={{ fontSize: '1.5rem', fontWeight: 'bold', marginBottom: '1rem', color: 'var(--text-color)' }}>Tudo ok, é só aguardar!</h2>
                        <p className="text-muted" style={{ fontSize: '1.05rem', lineHeight: '1.5' }}>A sua mensagem é...</p>
                        <div style={{ marginTop: '1.5rem', fontSize: '1.1rem', fontWeight: 600, padding: '1.5rem', background: 'var(--bg-secondary)', borderRadius: 'var(--radius-lg)', fontStyle: 'italic', borderLeft: '4px solid #FFD700' }}>
                            "{dailyMessage}"
                        </div>
                    </div>
                ) : (
                    <div className="fade-in" style={{ maxWidth: '400px', width: '100%', margin: '0 auto' }}>
                        <div style={{ background: 'var(--card-bg)', padding: '2rem 1.5rem', borderRadius: '32px', boxShadow: 'var(--shadow-lg)' }}>

                            <h1 style={{ fontSize: '1.75rem', fontWeight: '800', marginBottom: '0.5rem', color: 'var(--text-color)' }}>
                                Olá, {profile?.nome?.split(' ')[0]}
                            </h1>
                            <p className="text-muted" style={{ marginBottom: '2rem', fontSize: '0.95rem' }}>
                                Acione o botão por 2 segundos e tenha uma mensagem do dia exclusivamente para você.
                            </p>

                            {/* Mensagem de erro inline */}
                            {errorMsg && (
                                <div style={{
                                    background: 'rgba(224, 49, 49, 0.1)',
                                    color: '#e03131',
                                    padding: '0.75rem 1rem',
                                    borderRadius: 'var(--radius-md)',
                                    marginBottom: '1.5rem',
                                    fontSize: '0.85rem',
                                    fontWeight: 500,
                                }}>
                                    {errorMsg}
                                </div>
                            )}

                            {/* Loading state */}
                            {isLoadingAssistida ? (
                                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1rem', padding: '3rem 0' }}>
                                    <Loader size={40} className="spin" style={{ color: 'var(--primary-500)' }} />
                                    <span className="text-muted" style={{ fontSize: '0.9rem' }}>Verificando cadastro...</span>
                                </div>
                            ) : (
                                <div style={{
                                    display: 'flex',
                                    flexDirection: 'column',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    width: '100%',
                                    marginBottom: '1rem'
                                }}>
                                    <SunflowerButton
                                        progress={pressProgress}
                                        isTriggering={isTriggering}
                                        disabled={isTriggering || !assistidaId}
                                        onStart={startPress}
                                        onEnd={endPress}
                                    />
                                </div>
                            )}

                            <div style={{
                                marginTop: '2.5rem',
                                padding: '1rem',
                                background: 'var(--bg-secondary)',
                                borderRadius: '16px',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '0.75rem',
                                color: 'var(--text-muted)'
                            }}>
                                <Sparkles size={20} className="text-warning" style={{ color: '#f59f00' }} />
                                <span style={{ fontSize: '0.85rem', textAlign: 'left', lineHeight: 1.3 }}>
                                    Uma palavra amiga todos os dias para ajudar a <b>iluminar o seu momento</b>.
                                </span>
                            </div>

                            {/* Texto de progresso - fixo no final */}
                            {pressProgress > 0 && (
                                <div style={{
                                    marginTop: '1.5rem',
                                    fontSize: '0.95rem',
                                    fontWeight: 600,
                                    color: 'var(--warning-500)',
                                    textAlign: 'center',
                                    animation: 'pulse 1.5s infinite ease-in-out',
                                }}>
                                    Continue segurando...
                                </div>
                            )}

                            {/* Botão de localização temporária */}
                            {assistidaId && !isLoadingAssistida && (
                                <div style={{ marginTop: '1rem' }}>
                                    {tempActive ? (
                                        <div style={{
                                            padding: '0.75rem 1rem',
                                            background: 'rgba(25,113,194,0.1)',
                                            borderRadius: '12px',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'space-between',
                                            gap: '0.75rem',
                                        }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                <Navigation2 size={16} style={{ color: '#1971c2' }} />
                                                <span style={{ fontSize: '0.8rem', color: '#1971c2', fontWeight: 600 }}>
                                                    Localização temporária ativa até {tempUntil}
                                                </span>
                                            </div>
                                            <button
                                                onClick={handleCancelTempLocation}
                                                style={{
                                                    background: 'none', border: '1px solid #e03131',
                                                    color: '#e03131', borderRadius: '8px',
                                                    padding: '0.3rem 0.6rem', fontSize: '0.7rem',
                                                    cursor: 'pointer', fontWeight: 600
                                                }}
                                            >
                                                Cancelar
                                            </button>
                                        </div>
                                    ) : (
                                        <button
                                            onClick={() => setShowTempModal(true)}
                                            style={{
                                                width: '100%',
                                                padding: '0.75rem 1rem',
                                                background: 'var(--bg-secondary)',
                                                border: '1px solid var(--border-color)',
                                                borderRadius: '12px',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                gap: '0.6rem',
                                                color: 'var(--text-muted)',
                                                cursor: 'pointer',
                                                fontSize: '0.8rem',
                                                fontWeight: 500,
                                            }}
                                        >
                                            <Navigation2 size={15} />
                                            Estou em outro local
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {/* Modal de Localização Temporária */}
                {showTempModal && (
                    <div className="modal-overlay" onClick={() => setShowTempModal(false)} style={{ zIndex: 9999 }}>
                        <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 380, borderRadius: '20px' }}>
                            <div className="modal-header" style={{ borderBottom: 'none', paddingBottom: 0 }}>
                                <h2 className="modal-title" style={{ fontSize: '1.1rem' }}>
                                    <Navigation2 size={18} style={{ marginRight: '0.5rem', color: '#1971c2' }} />
                                    Informar Localização Temporária
                                </h2>
                            </div>
                            <div className="modal-body" style={{ paddingTop: '0.5rem' }}>
                                <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '1.25rem', lineHeight: '1.5' }}>
                                    Se você está em um local diferente da sua residência fixa, a patrulha pode incluir este ponto temporário na ronda. Escolha por quanto tempo você ficará aqui:
                                </p>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.25rem' }}>
                                    <Clock size={20} style={{ color: '#1971c2', flexShrink: 0 }} />
                                    <div style={{ flex: 1 }}>
                                        <label style={{ fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: 600, display: 'block', marginBottom: '0.4rem' }}>Duração</label>
                                        <select
                                            className="form-input form-select"
                                            value={tempDuration}
                                            onChange={e => setTempDuration(Number(e.target.value))}
                                            style={{ borderRadius: '10px' }}
                                        >
                                            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(h => (
                                                <option key={h} value={h}>{h} hora{h > 1 ? 's' : ''}</option>
                                            ))}
                                        </select>
                                    </div>
                                </div>
                                <button
                                    className="btn btn-primary w-full"
                                    style={{ borderRadius: '12px', justifyContent: 'center', padding: '0.75rem' }}
                                    onClick={handleSaveTempLocation}
                                    disabled={isSavingTemp}
                                >
                                    {isLocating ? <Loader size={16} className="spin" /> : <MapPin size={16} />}
                                    {isSavingTemp ? 'Obtendo GPS...' : 'Definir Minha Localização Atual'}
                                </button>
                                <button
                                    className="btn btn-secondary w-full"
                                    style={{ borderRadius: '12px', justifyContent: 'center', padding: '0.65rem', marginTop: '0.5rem' }}
                                    onClick={() => setShowTempModal(false)}
                                >
                                    Cancelar
                                </button>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
