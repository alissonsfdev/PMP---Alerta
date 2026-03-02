import React, { useState, useEffect } from 'react';
import { UserPlus, Shield, Users, Mail, Building, Trash2 } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { supabaseAdmin } from '../lib/adminClient';
import useAuthStore from '../store/authStore';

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
        if (!import.meta.env.VITE_SUPABASE_SERVICE_ROLE_KEY) {
            alert('A chave VITE_SUPABASE_SERVICE_ROLE_KEY não está configurada no arquivo .env. É necessária para criar usuários (Role: service_role). Adicione e reinicie o servidor.');
            return;
        }

        const targetCidadeId = isMaster() ? (cidadeId || null) : profile?.cidade_id;

        if (!targetCidadeId && !isMaster()) {
            alert('Você não tem uma cidade vinculada para registrar usuários.');
            return;
        }

        const targetRole = isMaster() ? userType : 'admin';

        setIsSaving(true);
        try {
            // 1. Create User in Auth using Service Role
            const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
                email,
                password: senha,
                email_confirm: true,
                user_metadata: { nome, role: targetRole }
            });

            if (authError) throw authError;

            // 2. Insert into 'usuarios' table
            const { error: dbError } = await supabase.from('usuarios').insert([{
                id: authData.user.id,
                email,
                nome,
                tipo: targetRole,
                cidade_id: targetCidadeId,
                senha_hash: 'managed_by_auth',
                ativo: true
            }]);

            if (dbError) {
                // Se falhou no DB, deleta do Auth para limpar a sujeira (opcional mas boa prática)
                await supabaseAdmin.auth.admin.deleteUser(authData.user.id);
                throw dbError;
            }

            alert('Administrador / Agente criado com sucesso!');
            setShowModal(false);
            setNome(''); setEmail(''); setSenha('');
            fetchUsuarios();

        } catch (error: any) {
            console.error('Erro ao criar usuário:', error);
            alert(`Falha: ${error.message}`);
        } finally {
            setIsSaving(false);
        }
    };

    const handleDeleteUser = async (user_id: string) => {
        if (!window.confirm("Atenção: deseja realmente revogar o acesso deste Agente? Ele não poderá mais acessar o painel.")) return;

        try {
            const { error } = await supabaseAdmin.auth.admin.deleteUser(user_id);
            if (error) throw error;

            // Auth cascade might delete 'usuarios' record depending on DB config, but let's delete explicitly
            await supabase.from('usuarios').delete().eq('id', user_id);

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

            <div className="table-container mt-6">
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
                                        {u.tipo === 'master' ? 'Master' : u.tipo === 'coordenador' ? 'Coordenador' : 'Admin'}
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

            {/* Create Admin Modal */}
            {showModal && (
                <div className="modal-overlay">
                    <div className="modal-content" style={{ maxWidth: '400px' }}>
                        <div className="modal-header">
                            <h2 className="modal-title">Novo Operador / Admin</h2>
                            <button className="btn btn-ghost" onClick={() => setShowModal(false)}>
                                <UserPlus size={20} />
                            </button>
                        </div>
                        <div className="modal-body">
                            <div className="form-group">
                                <label className="form-label">Nome Completo</label>
                                <div className="input-with-icon">
                                    <Users className="input-icon" size={18} />
                                    <input className="form-input" placeholder="Ex: Sargento Carlos" value={nome} onChange={e => setNome(e.target.value)} />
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

                            {isMaster() && (
                                <div className="form-group">
                                    <label className="form-label">Cargo</label>
                                    <div className="input-with-icon">
                                        <Shield className="input-icon" size={18} />
                                        <select className="form-input form-select" value={userType} onChange={e => setUserType(e.target.value as any)}>
                                            <option value="admin">Administrador / Agente</option>
                                            <option value="coordenador">Coordenador (Gestor Regional)</option>
                                        </select>
                                    </div>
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
                        <div className="modal-footer" style={{ marginTop: '1rem' }}>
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

