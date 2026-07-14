import React, { useState, useEffect } from 'react';
import { UserPlus, Shield, Users, Mail, Building, Trash2, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { adminCreateUser, adminDeleteUser } from '../lib/adminApi';
import useAuthStore from '../store/authStore';
import { MobileExpandableCard, ResponsiveDataTable } from '../components/responsive';

export default function EquipePage() {
    const { profile, selectedCityId, isMaster, isCoordenador } = useAuthStore();
    const [usuarios, setUsuarios] = useState<any[]>([]);
    const [cidades, setCidades] = useState<any[]>([]);

    const [showModal, setShowModal] = useState(false);
    const [nome, setNome] = useState('');
    const [email, setEmail] = useState('');
    const [senha, setSenha] = useState('');
    const [cidadeId, setCidadeId] = useState(profile?.cidade_id || '');
    const [userType, setUserType] = useState<'admin' | 'coordenador'>('admin');

    const [isSaving, setIsSaving] = useState(false);

    useEffect(() => {
        if (isMaster()) {
            fetchCidades();
        }
    }, [isMaster]);

    useEffect(() => {
        fetchUsuarios();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedCityId, profile?.cidade_id]);

    const fetchCidades = async () => {
        const { data } = await supabase.from('cidades').select('id, nome').order('nome');
        if (data) setCidades(data);
    };

    const fetchUsuarios = async () => {
        let query = supabase.from('usuarios').select(`
            id, email, nome, tipo, ativo, created_at,
            cidades (nome)
        `).in('tipo', ['master', 'coordenador', 'admin']).order('created_at', { ascending: false });

        if (selectedCityId) {
            query = query.eq('cidade_id', selectedCityId);
        } else if (!isMaster() && profile?.cidade_id) {
            query = query.eq('cidade_id', profile.cidade_id);
            // Se for coordenador, exibe os admins (e ele mesmo) da sua cidade, 
            // no authStore as queries comuns já herdam, mas mantemos o eq explicitly
        }

        const { data, error } = await query;
        if (!error && data) {
            setUsuarios(data);
        }
    };

    const handleCreateAdmin = async () => {
        if (!nome || !email || !senha) {
            alert('Preencha nome, email e senha!');
            return;
        }
        if (senha.length < 8) {
            alert('A senha deve ter no mínimo 8 caracteres.');
            return;
        }

        const targetCidadeId = isMaster() ? (cidadeId || null) : profile?.cidade_id;

        if (!targetCidadeId && !isMaster()) {
            alert('Você não tem uma cidade vinculada para registrar usuários.');
            return;
        }

        const targetRole = (isMaster() || isCoordenador()) ? userType : 'admin';

        setIsSaving(true);
        try {
            // Criar usuário via Edge Function segura (server-side)
            const result = await adminCreateUser({
                email,
                password: senha,
                nome,
                role: targetRole as 'admin' | 'coordenador' | 'assistida',
                cidade_id: targetCidadeId,
            });

            if (!result.success) {
                throw new Error(result.error || 'Erro desconhecido');
            }

            alert('Administrador / Agente criado com sucesso!');
            setShowModal(false);
            setNome(''); setEmail(''); setSenha('');
            fetchUsuarios();

        } catch (error: any) {
            alert(`Falha: ${error.message}`);
        } finally {
            setIsSaving(false);
        }
    };

    const handleDeleteUser = async (user_id: string) => {
        if (!window.confirm("Atenção: deseja realmente revogar o acesso deste Agente? Ele não poderá mais acessar o painel.")) return;

        try {
            // Deletar via Edge Function segura (server-side)
            const result = await adminDeleteUser(user_id);
            if (!result.success) throw new Error(result.error || 'Erro desconhecido');

            alert('Usuário removido!');
            fetchUsuarios();
        } catch (error: any) {
            alert(`Erro ao deletar: ${error.message}`);
        }
    }

    return (
        <div className="fade-in">
            <div className="header">
                <div>
                    <h1 className="header-title">Equipe & Operadores</h1>
                    <p className="text-muted text-sm mt-1">Gerencie os administradores e agentes da Guarda Municipal com acesso ao painel.</p>
                </div>
                <div className="header-actions">
                    <button className="btn btn-primary" onClick={() => setShowModal(true)}>
                        <UserPlus size={18} />
                        Novo Operador
                    </button>
                </div>
            </div>

            <ResponsiveDataTable
                className="mt-6"
                mobileCards={
                    usuarios.length === 0 ? (
                        <div className="card text-center text-muted">Nenhum operador encontrado no momento.</div>
                    ) : (
                        <div className="mobile-expandable-list">
                            {usuarios.map((u) => (
                                <MobileExpandableCard
                                    key={u.id}
                                    title={u.nome}
                                    subtitle={u.email}
                                    status={
                                        <span className={`badge ${u.tipo === 'master' ? 'badge-primary' : u.tipo === 'coordenador' ? 'badge-success' : 'badge-warning'}`}>
                                            {u.tipo === 'master' ? 'Master' : u.tipo === 'coordenador' ? 'Coordenador' : 'Operador'}
                                        </span>
                                    }
                                    primaryInfo={[{ label: 'Cidade', value: u.cidades?.nome || 'N/A (Global)' }]}
                                    expandedInfo={[
                                        { label: 'Email', value: u.email },
                                        { label: 'Função', value: u.tipo === 'master' ? 'Master' : u.tipo === 'coordenador' ? 'Coordenador' : 'Operador' },
                                        { label: 'Cidade / Jurisdição', value: u.cidades?.nome || 'N/A (Global)' },
                                    ]}
                                    actions={u.id !== profile?.id ? [
                                        { label: 'Remover acesso', onClick: () => handleDeleteUser(u.id), primary: true, destructive: true, icon: <Trash2 size={16} /> },
                                    ] : []}
                                />
                            ))}
                        </div>
                    )
                }
            >
                <div className="table-container">
                    <table className="table">
                    <thead>
                        <tr>
                            <th>Nome</th>
                            <th>Email</th>
                            <th>Função</th>
                            <th>Cidade / Jurisdição</th>
                            <th className="text-right">Ação</th>
                        </tr>
                    </thead>
                    <tbody>
                        {usuarios.map(u => (
                            <tr key={u.id}>
                                <td>
                                    <div className="flex items-center gap-3">
                                        <div className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center text-primary font-bold">
                                            {u.nome.charAt(0).toUpperCase()}
                                        </div>
                                        <span className="font-medium text-foreground">{u.nome}</span>
                                    </div>
                                </td>
                                <td>{u.email}</td>
                                <td>
                                    <span className={`badge ${u.tipo === 'master' ? 'badge-primary' : u.tipo === 'coordenador' ? 'badge-success' : 'badge-warning'}`}>
                                        {u.tipo === 'master' ? 'Master' : u.tipo === 'coordenador' ? 'Coordenador' : 'Operador'}
                                    </span>
                                </td>
                                <td>{u.cidades?.nome || 'N/A (Global)'}</td>
                                <td className="text-right">
                                    {u.id !== profile?.id && (
                                        <button className="btn btn-ghost" title="Remover" onClick={() => handleDeleteUser(u.id)}>
                                            <Trash2 size={18} className="text-danger" />
                                        </button>
                                    )}
                                </td>
                            </tr>
                        ))}
                        {usuarios.length === 0 && (
                            <tr>
                                <td colSpan={5} className="text-center py-8 text-muted">
                                    Nenhum operador encontrado no momento.
                                </td>
                            </tr>
                        )}
                    </tbody>
                    </table>
                </div>
            </ResponsiveDataTable>

            {/* Create Admin Modal */}
            {showModal && (
                <div className="modal-overlay" onClick={() => setShowModal(false)}>
                    <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
                        <div className="modal-header">
                            <h2 className="modal-title">Novo Operador / Admin</h2>
                            <button className="btn btn-ghost btn-icon" onClick={() => setShowModal(false)}>
                                <X size={18} />
                            </button>
                        </div>
                        <div className="modal-body">
                            <div className="form-group">
                                <label className="form-label">Nome Completo</label>
                                <div className="input-with-icon">
                                    <Users className="input-icon" size={18} />
                                    <input className="form-input" placeholder="Ex: Agente Policial" value={nome} onChange={e => setNome(e.target.value)} />
                                </div>
                            </div>
                            <div className="form-group">
                                <label className="form-label">Email de Acesso</label>
                                <div className="input-with-icon">
                                    <Mail className="input-icon" size={18} />
                                    <input className="form-input" type="email" placeholder="carlos@pmp.gov.br" value={email} onChange={e => setEmail(e.target.value)} />
                                </div>
                            </div>
                            <div className="form-group">
                                <label className="form-label">Senha Inicial</label>
                                <div className="input-with-icon">
                                    <Shield className="input-icon" size={18} />
                                    <input className="form-input" type="text" placeholder="Senha provisória" value={senha} onChange={e => setSenha(e.target.value)} />
                                </div>
                            </div>

                            {(isMaster() || isCoordenador()) && (
                                <div className="form-group">
                                    <label className="form-label">Cargo / Função</label>
                                    <div className="input-with-icon">
                                        <Shield className="input-icon" size={18} />
                                        <select className="form-input form-select" value={userType} onChange={e => setUserType(e.target.value as any)}>
                                            <option value="admin">Operador (Agente de Campo)</option>
                                            <option value="coordenador">Coordenador (Gestor Regional)</option>
                                        </select>
                                    </div>
                                    <p className="text-xs text-muted mt-1">
                                        {userType === 'admin'
                                            ? 'Operador: executa patrulhas, faz check-ins e relatórios.'
                                            : 'Coordenador: gerencia operadores, encerra patrulhas e configura rondas.'}
                                    </p>
                                </div>
                            )}

                            {isMaster() && (
                                <div className="form-group">
                                    <label className="form-label">Cidade / Unidade</label>
                                    <div className="input-with-icon">
                                        <Building className="input-icon" size={18} />
                                        <select className="form-input form-select" value={cidadeId} onChange={e => setCidadeId(e.target.value)}>
                                            <option value="">Selecione a cidade...</option>
                                            {cidades.map(c => (
                                                <option key={c.id} value={c.id}>{c.nome}</option>
                                            ))}
                                        </select>
                                    </div>
                                    <p className="text-xs text-muted mt-1">Este operador só enxergará dados desta cidade.</p>
                                </div>
                            )}
                        </div>
                        <div className="modal-footer">
                            <button className="btn btn-secondary" onClick={() => setShowModal(false)} disabled={isSaving}>Cancelar</button>
                            <button className="btn btn-primary" onClick={handleCreateAdmin} disabled={isSaving}>
                                {isSaving ? 'Cadastrando...' : 'Cadastrar Agente'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

