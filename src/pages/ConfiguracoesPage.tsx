import { useEffect, useState } from 'react';
import { Settings, User, Key, Save, AlertCircle, Bell, RefreshCw, Zap, Trash2 } from 'lucide-react';
import useAuthStore from '../store/authStore';
import { supabase } from '../lib/supabase';
import { triggerPushDispatch } from '../services/pushNotificationService';

export default function ConfiguracoesPage() {
    const { profile, setProfile, checkSession } = useAuthStore();
    const [currentPassword, setCurrentPassword] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [nome, setNome] = useState(profile?.nome || '');
    const [isSavingProfile, setIsSavingProfile] = useState(false);
    const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);
    const [message, setMessage] = useState({ text: '', type: '' });

    useEffect(() => {
        setNome(profile?.nome || '');
    }, [profile?.nome]);

    const clearMessageSoon = () => {
        window.setTimeout(() => setMessage({ text: '', type: '' }), 3000);
    };

    const handleSaveProfile = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!profile) return;

        const nomeTrimmed = nome.trim();
        if (!nomeTrimmed) {
            setMessage({ text: 'Informe seu nome completo.', type: 'error' });
            clearMessageSoon();
            return;
        }

        setIsSavingProfile(true);
        setMessage({ text: '', type: '' });
        try {
            const { error } = await supabase
                .from('usuarios')
                .update({ nome: nomeTrimmed })
                .eq('id', profile.id);

            if (error) throw error;

            setProfile({ ...profile, nome: nomeTrimmed });
            setMessage({ text: 'Perfil atualizado com sucesso.', type: 'success' });
        } catch (err: any) {
            setMessage({ text: `Erro ao atualizar perfil: ${err?.message || 'tente novamente.'}`, type: 'error' });
        } finally {
            setIsSavingProfile(false);
            clearMessageSoon();
        }
    };

    const handleUpdatePassword = async (e: React.FormEvent) => {
        e.preventDefault();
        setMessage({ text: '', type: '' });

        if (!profile?.email) {
            setMessage({ text: 'Sessão inválida. Faça login novamente.', type: 'error' });
            clearMessageSoon();
            return;
        }

        if (!currentPassword) {
            setMessage({ text: 'Informe a senha atual.', type: 'error' });
            clearMessageSoon();
            return;
        }

        if (newPassword !== confirmPassword) {
            setMessage({ text: 'A nova senha e a confirmação não coincidem.', type: 'error' });
            clearMessageSoon();
            return;
        }

        if (newPassword.length < 6) {
            setMessage({ text: 'A nova senha deve ter pelo menos 6 caracteres.', type: 'error' });
            clearMessageSoon();
            return;
        }

        setIsUpdatingPassword(true);
        try {
            const { error: reauthError } = await supabase.auth.signInWithPassword({
                email: profile.email,
                password: currentPassword,
            });
            if (reauthError) {
                setMessage({ text: 'Senha atual inválida.', type: 'error' });
                clearMessageSoon();
                return;
            }

            const { error } = await supabase.auth.updateUser({ password: newPassword });
            if (error) throw error;

            await checkSession();

            setMessage({ text: 'Senha atualizada com sucesso.', type: 'success' });
            setCurrentPassword('');
            setNewPassword('');
            setConfirmPassword('');
        } catch (err: any) {
            setMessage({ text: `Erro ao atualizar senha: ${err?.message || 'tente novamente.'}`, type: 'error' });
        } finally {
            setIsUpdatingPassword(false);
            clearMessageSoon();
        }
    };

    return (
        <>
            <div className="header">
                <h1 className="header-title">Configurações</h1>
            </div>

            <div className="page-content">
                <div className="page-header">
                    <h2 className="page-title">Configurações da Conta</h2>
                    <p className="page-description">Gerencie as suas informações pessoais e credenciais de acesso.</p>
                </div>

                {message.text && (
                    <div className={`badge ${message.type === 'error' ? 'badge-danger' : 'badge-success'}`} style={{ marginBottom: '1.5rem', padding: '1rem', fontSize: '1rem', display: 'flex', gap: '8px' }}>
                        <AlertCircle size={18} />
                        {message.text}
                    </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: '2rem' }}>

                    {/* Perfil Section */}
                    <div className="card">
                        <div className="card-header" style={{ marginBottom: '1.5rem' }}>
                            <div className="flex items-center gap-3">
                                <div className="stat-icon blue">
                                    <User size={22} />
                                </div>
                                <h3 className="card-title" style={{ margin: 0 }}>Meu Perfil</h3>
                            </div>
                        </div>

                        <form onSubmit={handleSaveProfile} style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                            <div className="form-group mb-0">
                                <label className="form-label">Nome Completo</label>
                                <input
                                    className="form-input"
                                    value={nome}
                                    onChange={(e) => setNome(e.target.value)}
                                    disabled={!profile || isSavingProfile}
                                />
                            </div>

                            <div className="form-group mb-0">
                                <label className="form-label">E-mail</label>
                                <input
                                    className="form-input"
                                    type="email"
                                    defaultValue={profile?.email}
                                    readOnly
                                    style={{ background: 'var(--surface-color)', color: 'var(--text-muted)' }}
                                />
                                <div className="text-xs text-muted" style={{ marginTop: '0.25rem' }}>O e-mail não pode ser alterado.</div>
                            </div>

                            <div className="form-group mb-0">
                                <label className="form-label">Tipo de Acesso</label>
                                <input
                                    className="form-input"
                                    defaultValue={profile?.tipo?.toUpperCase()}
                                    readOnly
                                    style={{ background: 'var(--surface-color)', color: 'var(--text-muted)' }}
                                />
                            </div>

                            <button
                                className="btn btn-primary"
                                type="submit"
                                disabled={!profile || isSavingProfile || !nome.trim() || nome.trim() === (profile?.nome || '')}
                                style={{ marginTop: '0.5rem' }}
                            >
                                <Save size={16} />
                                {isSavingProfile ? 'Salvando...' : 'Salvar Perfil'}
                            </button>
                        </form>
                    </div>

                    {/* Senha Section */}
                    <div className="card">
                        <div className="card-header" style={{ marginBottom: '1.5rem' }}>
                            <div className="flex items-center gap-3">
                                <div className="stat-icon yellow">
                                    <Key size={22} />
                                </div>
                                <h3 className="card-title" style={{ margin: 0 }}>Alterar Senha</h3>
                            </div>
                        </div>

                        <form onSubmit={handleUpdatePassword} style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                            <div className="form-group mb-0">
                                <label className="form-label">Senha Atual</label>
                                <input
                                    className="form-input"
                                    type="password"
                                    value={currentPassword}
                                    onChange={(e) => setCurrentPassword(e.target.value)}
                                    required
                                />
                            </div>

                            <div className="form-group mb-0">
                                <label className="form-label">Nova Senha</label>
                                <input
                                    className="form-input"
                                    type="password"
                                    placeholder="Mínimo 6 caracteres"
                                    value={newPassword}
                                    onChange={(e) => setNewPassword(e.target.value)}
                                    required
                                />
                            </div>

                            <div className="form-group mb-0">
                                <label className="form-label">Confirme a Nova Senha</label>
                                <input
                                    className="form-input"
                                    type="password"
                                    placeholder="Repita a nova senha"
                                    value={confirmPassword}
                                    onChange={(e) => setConfirmPassword(e.target.value)}
                                    required
                                />
                            </div>

                            <button
                                className="btn btn-primary"
                                type="submit"
                                disabled={isUpdatingPassword || !currentPassword || !newPassword || !confirmPassword}
                                style={{ marginTop: '0.5rem' }}
                            >
                                <Key size={16} />
                                {isUpdatingPassword ? 'Atualizando...' : 'Atualizar Senha'}
                            </button>
                        </form>
                    </div>

                </div>

                {/* Push Diagnostics — Master only */}
                {(profile?.tipo === 'master' || profile?.tipo === 'coordenador') && (
                    <PushDiagnostics />
                )}
            </div>
        </>
    );
}

function PushDiagnostics() {
    const [diag, setDiag] = useState<any>(null);
    const [isLoading, setIsLoading] = useState(false);
    const [actionMsg, setActionMsg] = useState('');

    const runDiagnostic = async () => {
        setIsLoading(true);
        setActionMsg('');
        try {
            const results: any = {};

            // Outbox summary
            const { data: outboxSummary } = await supabase
                .from('push_notification_outbox')
                .select('status')
                .order('created_at', { ascending: false })
                .limit(500);

            if (outboxSummary) {
                const counts: Record<string, number> = {};
                outboxSummary.forEach((r: any) => {
                    counts[r.status] = (counts[r.status] || 0) + 1;
                });
                results.outbox = counts;
                results.outboxTotal = outboxSummary.length;
            }

            // Recent failed
            const { data: recentFailed } = await supabase
                .from('push_notification_outbox')
                .select('id, event_type, titulo, status, attempts, last_error, created_at, updated_at')
                .in('status', ['failed', 'retry', 'processing'])
                .order('updated_at', { ascending: false })
                .limit(5);
            results.recentProblems = recentFailed || [];

            // Active device tokens
            const { count: activeTokens } = await supabase
                .from('push_device_tokens')
                .select('id', { count: 'exact', head: true })
                .eq('ativo', true);
            results.activeTokens = activeTokens || 0;

            // Stuck items (processing > 5 min)
            const fiveMinAgo = new Date(Date.now() - 5 * 60000).toISOString();
            const { data: stuckItems } = await supabase
                .from('push_notification_outbox')
                .select('id')
                .eq('status', 'processing')
                .lt('updated_at', fiveMinAgo);
            results.stuckCount = stuckItems?.length || 0;

            // Recent delivery
            const { data: recentDelivery } = await supabase
                .from('push_notification_delivery_logs')
                .select('status, created_at')
                .order('created_at', { ascending: false })
                .limit(20);
            if (recentDelivery) {
                const dCounts: Record<string, number> = {};
                recentDelivery.forEach((r: any) => {
                    dCounts[r.status] = (dCounts[r.status] || 0) + 1;
                });
                results.deliveryRecent = dCounts;
            }

            // Escalation flood check
            const { count: escalationPending } = await supabase
                .from('push_notification_outbox')
                .select('id', { count: 'exact', head: true })
                .eq('event_type', 'notificacao_escalada')
                .in('status', ['pending', 'retry']);
            results.escalationPending = escalationPending || 0;

            setDiag(results);
        } catch (err: any) {
            setActionMsg('Erro: ' + err.message);
        } finally {
            setIsLoading(false);
        }
    };

    const handleRecoverStuck = async () => {
        setActionMsg('');
        try {
            const fiveMinAgo = new Date(Date.now() - 5 * 60000).toISOString();
            const { data, error } = await supabase
                .from('push_notification_outbox')
                .update({ status: 'pending', updated_at: new Date().toISOString() })
                .eq('status', 'processing')
                .lt('updated_at', fiveMinAgo)
                .select('id');
            if (error) throw error;
            setActionMsg(`${data?.length || 0} item(ns) recuperado(s). Re-executando diagnóstico...`);
            setTimeout(runDiagnostic, 1000);
        } catch (err: any) {
            setActionMsg('Erro ao recuperar: ' + err.message);
        }
    };

    const handleCleanEscalation = async () => {
        setActionMsg('');
        try {
            const { data, error } = await supabase
                .from('push_notification_outbox')
                .delete()
                .eq('event_type', 'notificacao_escalada')
                .in('status', ['pending', 'retry'])
                .select('id');
            if (error) throw error;
            setActionMsg(`${data?.length || 0} escalação(ões) pendente(s) removida(s).`);
            setTimeout(runDiagnostic, 1000);
        } catch (err: any) {
            setActionMsg('Erro ao limpar: ' + err.message);
        }
    };

    const handleForcePush = async () => {
        setActionMsg('Disparando push dispatcher...');
        try {
            await triggerPushDispatch(true);
            setActionMsg('Push dispatcher executado com sucesso!');
            setTimeout(runDiagnostic, 2000);
        } catch (err: any) {
            setActionMsg('Erro: ' + err.message);
        }
    };

    return (
        <div className="card" style={{ marginTop: '2rem' }}>
            <div className="card-header" style={{ marginBottom: '1rem' }}>
                <div className="flex items-center gap-3">
                    <div className="stat-icon red">
                        <Bell size={22} />
                    </div>
                    <h3 className="card-title" style={{ margin: 0 }}>Diagnóstico Push Notifications</h3>
                </div>
            </div>

            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
                <button className="btn btn-primary btn-sm" onClick={runDiagnostic} disabled={isLoading}>
                    {isLoading ? <><div className="spinner" style={{ width: 14, height: 14 }} /> Analisando...</> : <><RefreshCw size={14} /> Executar Diagnóstico</>}
                </button>
                <button className="btn btn-warning btn-sm" onClick={handleForcePush}>
                    <Zap size={14} /> Forçar Dispatch
                </button>
                {diag?.stuckCount > 0 && (
                    <button className="btn btn-secondary btn-sm" onClick={handleRecoverStuck}>
                        <RefreshCw size={14} /> Recuperar {diag.stuckCount} Preso(s)
                    </button>
                )}
                {diag?.escalationPending > 5 && (
                    <button className="btn btn-danger btn-sm" onClick={handleCleanEscalation}>
                        <Trash2 size={14} /> Limpar {diag.escalationPending} Escalações
                    </button>
                )}
            </div>

            {actionMsg && (
                <div className="badge badge-info" style={{ padding: '0.5rem 0.75rem', marginBottom: '1rem', fontSize: '0.75rem', display: 'block' }}>
                    {actionMsg}
                </div>
            )}

            {diag && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0.75rem', marginBottom: '1rem' }}>
                    <div style={{ padding: '0.75rem', background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)', textAlign: 'center' }}>
                        <div className="text-xs text-muted">Tokens Ativos</div>
                        <div style={{ fontSize: '1.5rem', fontWeight: 700, color: diag.activeTokens > 0 ? 'var(--success-500)' : 'var(--danger-500)' }}>
                            {diag.activeTokens}
                        </div>
                    </div>
                    <div style={{ padding: '0.75rem', background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)', textAlign: 'center' }}>
                        <div className="text-xs text-muted">Pending</div>
                        <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--warning-500)' }}>
                            {diag.outbox?.pending || 0}
                        </div>
                    </div>
                    <div style={{ padding: '0.75rem', background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)', textAlign: 'center' }}>
                        <div className="text-xs text-muted">Processing</div>
                        <div style={{ fontSize: '1.5rem', fontWeight: 700, color: (diag.outbox?.processing || 0) > 0 ? 'var(--danger-500)' : 'var(--text-muted)' }}>
                            {diag.outbox?.processing || 0}
                        </div>
                    </div>
                    <div style={{ padding: '0.75rem', background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)', textAlign: 'center' }}>
                        <div className="text-xs text-muted">Sent</div>
                        <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--success-500)' }}>
                            {diag.outbox?.sent || 0}
                        </div>
                    </div>
                    <div style={{ padding: '0.75rem', background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)', textAlign: 'center' }}>
                        <div className="text-xs text-muted">Failed</div>
                        <div style={{ fontSize: '1.5rem', fontWeight: 700, color: (diag.outbox?.failed || 0) > 0 ? 'var(--danger-500)' : 'var(--text-muted)' }}>
                            {diag.outbox?.failed || 0}
                        </div>
                    </div>
                    <div style={{ padding: '0.75rem', background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)', textAlign: 'center' }}>
                        <div className="text-xs text-muted">Stuck</div>
                        <div style={{ fontSize: '1.5rem', fontWeight: 700, color: diag.stuckCount > 0 ? 'var(--danger-500)' : 'var(--success-500)' }}>
                            {diag.stuckCount}
                        </div>
                    </div>
                </div>
            )}

            {diag?.recentProblems?.length > 0 && (
                <div style={{ marginTop: '0.5rem' }}>
                    <div className="text-xs font-semibold" style={{ marginBottom: '0.5rem' }}>Problemas Recentes:</div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                        {diag.recentProblems.map((p: any) => (
                            <div key={p.id} style={{
                                padding: '0.5rem 0.75rem',
                                background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-sm)',
                                fontSize: 'var(--font-size-xs)',
                            }}>
                                <span className={`badge ${p.status === 'failed' ? 'badge-danger' : p.status === 'processing' ? 'badge-warning' : 'badge-info'}`} style={{ fontSize: '0.6rem', marginRight: '0.5rem' }}>
                                    {p.status}
                                </span>
                                <strong>{p.event_type}</strong>: {p.titulo}
                                {p.last_error && (
                                    <div className="text-muted" style={{ marginTop: '0.15rem', fontSize: '0.65rem' }}>
                                        Erro: {p.last_error?.substring(0, 120)}
                                    </div>
                                )}
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}
