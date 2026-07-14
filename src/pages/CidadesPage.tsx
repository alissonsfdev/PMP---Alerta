import { useState, useEffect } from 'react';
import { Building2, Plus, Trash2, Lock, Unlock } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { MobileExpandableCard, ResponsiveDataTable } from '../components/responsive';

export default function CidadesPage() {
    const [cidades, setCidades] = useState<any[]>([]);
    const [showModal, setShowModal] = useState(false);
    const [nome, setNome] = useState('');
    const [estado, setEstado] = useState('AL');
    const [isSaving, setIsSaving] = useState(false);

    useEffect(() => {
        fetchCidades();
    }, []);

    const fetchCidades = async () => {
        const { data, error } = await supabase.from('cidades').select('*').order('nome');
        if (!error && data) {
            setCidades(data);
        }
    };

    const handleSaveCidade = async () => {
        if (!nome) {
            alert('Preencha o nome da cidade.');
            return;
        }
        setIsSaving(true);
        const { error } = await supabase.from('cidades').insert([{ nome, estado }]);
        setIsSaving(false);
        if (error) {
            alert('Erro ao salvar cidade: ' + error.message);
        } else {
            setShowModal(false);
            setNome('');
            setEstado('AL');
            fetchCidades();
        }
    };

    const handleDelete = async (id: string, nome_cidade: string) => {
        if (!window.confirm(`Tem certeza que deseja apagar a cidade "${nome_cidade}"? TODOS os usuários, assistidas e dados associados a ela poderão ser apagados.`)) return;

        const { error } = await supabase.from('cidades').delete().eq('id', id);
        if (error) {
            alert('Erro ao excluir cidade: ' + error.message);
        } else {
            fetchCidades();
        }
    };

    const handleToggleBlock = async (id: string, currentBlocked: boolean, nome_cidade: string) => {
        const action = currentBlocked ? 'desbloquear' : 'bloquear';
        if (!window.confirm(`Deseja ${action} inserções de dados para a cidade "${nome_cidade}"?`)) return;

        const { error } = await supabase
            .from('cidades')
            .update({ bloqueada: !currentBlocked })
            .eq('id', id);

        if (error) {
            alert('Erro ao atualizar bloqueio: ' + error.message);
        } else {
            fetchCidades();
        }
    };

    return (
        <div className="fade-in">
            <div className="header">
                <div>
                    <h1 className="header-title">Cidades</h1>
                    <p className="text-muted text-sm mt-1">Cadastro e administração das cidades monitoradas.</p>
                </div>
                <div className="header-actions">
                    <button className="btn btn-primary" onClick={() => setShowModal(true)}>
                        <Plus size={18} /> Nova Cidade
                    </button>
                </div>
            </div>

            <div className="page-content" style={{ maxWidth: '800px' }}>
                <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
                    <ResponsiveDataTable
                        mobileCards={
                            <div className="mobile-expandable-list">
                                {cidades.map((c) => (
                                    <MobileExpandableCard
                                        key={c.id}
                                        title={c.nome}
                                        subtitle={`Estado: ${c.estado}`}
                                        status={c.bloqueada ? (
                                            <span className="badge badge-danger"><Lock size={11} /> Bloqueada</span>
                                        ) : (
                                            <span className="badge badge-success"><Unlock size={11} /> Ativa</span>
                                        )}
                                        expandedInfo={[
                                            { label: 'Estado', value: c.estado },
                                            { label: 'Status', value: c.bloqueada ? 'Bloqueada para inserções' : 'Ativa para inserções' },
                                        ]}
                                        actions={[
                                            {
                                                label: c.bloqueada ? 'Desbloquear inserções' : 'Bloquear inserções',
                                                onClick: () => handleToggleBlock(c.id, !!c.bloqueada, c.nome),
                                                primary: true,
                                                icon: c.bloqueada ? <Unlock size={16} /> : <Lock size={16} />,
                                            },
                                            { label: 'Excluir cidade', onClick: () => handleDelete(c.id, c.nome), destructive: true, icon: <Trash2 size={16} /> },
                                        ]}
                                    />
                                ))}
                            </div>
                        }
                    >
                    <div className="table-container">
                        <table className="table">
                            <thead>
                                <tr>
                                    <th>Nome da Cidade</th>
                                    <th>Estado</th>
                                    <th style={{ textAlign: 'center' }}>Status</th>
                                    <th className="text-right">Ações</th>
                                </tr>
                            </thead>
                            <tbody>
                                {cidades.map(c => (
                                    <tr key={c.id}>
                                        <td style={{ fontWeight: 500 }}>
                                            <div className="flex items-center gap-2">
                                                <Building2 size={16} className="text-muted" />
                                                {c.nome}
                                            </div>
                                        </td>
                                        <td>{c.estado}</td>
                                        <td style={{ textAlign: 'center' }}>
                                            {c.bloqueada ? (
                                                <span className="badge badge-danger" style={{ fontSize: '0.65rem' }}>
                                                    <Lock size={11} style={{ marginRight: 4 }} /> Bloqueada
                                                </span>
                                            ) : (
                                                <span className="badge badge-success" style={{ fontSize: '0.65rem' }}>
                                                    <Unlock size={11} style={{ marginRight: 4 }} /> Ativa
                                                </span>
                                            )}
                                        </td>
                                        <td className="text-right" style={{ display: 'flex', gap: '0.25rem', justifyContent: 'flex-end' }}>
                                            <button
                                                className={`btn btn-ghost btn-sm ${c.bloqueada ? 'text-success' : 'text-warning'}`}
                                                title={c.bloqueada ? 'Desbloquear inserções' : 'Bloquear inserções'}
                                                onClick={() => handleToggleBlock(c.id, !!c.bloqueada, c.nome)}
                                            >
                                                {c.bloqueada ? <Unlock size={16} /> : <Lock size={16} />}
                                            </button>
                                            <button className="btn btn-ghost btn-sm text-danger" onClick={() => handleDelete(c.id, c.nome)}>
                                                <Trash2 size={16} />
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    </ResponsiveDataTable>
                    {cidades.length === 0 && (
                        <div className="empty-state" style={{ padding: '3rem 2rem' }}>
                            <Building2 size={48} className="empty-state-icon" />
                            <div className="empty-state-title">Nenhuma cidade cadastrada</div>
                            <div className="empty-state-text">Adicione cidades para começar o monitoramento.</div>
                        </div>
                    )}
                </div>
            </div>

            {/* Modal */}
            {showModal && (
                <div className="modal-overlay">
                    <div className="modal-content" style={{ maxWidth: '400px' }}>
                        <div className="modal-header">
                            <h2 className="modal-title">Nova Cidade</h2>
                            <button className="btn btn-ghost" onClick={() => setShowModal(false)}><Plus size={20} style={{ transform: 'rotate(45deg)' }} /></button>
                        </div>
                        <div className="modal-body">
                            <div className="form-group">
                                <label className="form-label">Nome da Cidade</label>
                                <input className="form-input" placeholder="Ex: Maceió" value={nome} onChange={e => setNome(e.target.value)} />
                            </div>
                            <div className="form-group">
                                <label className="form-label">UF (Estado)</label>
                                <input className="form-input" placeholder="Ex: AL" maxLength={2} value={estado} onChange={e => setEstado(e.target.value.toUpperCase())} />
                            </div>
                        </div>
                        <div className="modal-footer">
                            <button className="btn btn-secondary" onClick={() => setShowModal(false)} disabled={isSaving}>Cancelar</button>
                            <button className="btn btn-primary" onClick={handleSaveCidade} disabled={isSaving}>
                                {isSaving ? 'Salvando...' : 'Salvar Cidade'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
