import { useState } from 'react';
import { Settings, User, Key, Save, AlertCircle } from 'lucide-react';
import useAuthStore from '../store/authStore';

export default function ConfiguracoesPage() {
    const { profile } = useAuthStore();
    const [currentPassword, setCurrentPassword] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [loading, setLoading] = useState(false);
    const [message, setMessage] = useState({ text: '', type: '' });

    const handleSaveProfile = (e: React.FormEvent) => {
        e.preventDefault();
        // TODO: Implement Supabase update for profile
        setMessage({ text: 'Perfil atualizado com sucesso (Visual apenas).', type: 'success' });
        setTimeout(() => setMessage({ text: '', type: '' }), 3000);
    };

    const handleUpdatePassword = (e: React.FormEvent) => {
        e.preventDefault();
        setMessage({ text: '', type: '' });

        if (newPassword !== confirmPassword) {
            setMessage({ text: 'A nova senha e a confirmação não coincidem.', type: 'error' });
            return;
        }

        if (newPassword.length < 6) {
            setMessage({ text: 'A nova senha deve ter pelo menos 6 caracteres.', type: 'error' });
            return;
        }

        // TODO: Implement Supabase auth.updateUser for password change
        setLoading(true);
        setTimeout(() => {
            setLoading(false);
            setMessage({ text: 'Senha atualizada com sucesso (Visual apenas).', type: 'success' });
            setCurrentPassword('');
            setNewPassword('');
            setConfirmPassword('');
        }, 1000);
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

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '2rem' }}>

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
                                    defaultValue={profile?.nome}
                                    readOnly // TODO: make editable when linked to real update function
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

                            <button className="btn btn-primary" type="submit" disabled style={{ marginTop: '0.5rem' }}>
                                <Save size={16} />
                                Salvar Perfil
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
                                disabled={loading || !newPassword || !confirmPassword}
                                style={{ marginTop: '0.5rem' }}
                            >
                                <Key size={16} />
                                {loading ? 'Atualizando...' : 'Atualizar Senha'}
                            </button>
                        </form>
                    </div>

                </div>
            </div>
        </>
    );
}
