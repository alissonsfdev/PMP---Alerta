import { useState, useEffect } from 'react';
import useAuthStore from '../store/authStore';
import { Shield, Search, AlertTriangle, Fingerprint, Save, X, Edit2 } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { MobileExpandableCard, ResponsiveDataTable } from '../components/responsive';

interface Agressor {
    id: string;
    assistida_id: string;
    nome_completo: string;
    cpf: string;
    foto_url: string | null;
    distancia_minima_restricao_metros: number;
    nivel_risco: string;
    possui_medida_restritiva: boolean;
    observacoes: string;
    assistidas?: {
        nome_completo: string;
    };
}

export default function AgressoresPage() {
    const { profile, isMaster, selectedCityId } = useAuthStore();
    const [agressores, setAgressores] = useState<Agressor[]>([]);
    const [searchTerm, setSearchTerm] = useState('');
    const [loading, setLoading] = useState(true);
    const [selectedAgressor, setSelectedAgressor] = useState<Agressor | null>(null);
    const [showModal, setShowModal] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [obsText, setObsText] = useState('');

    const handleOpenModal = (agressor: Agressor) => {
        setSelectedAgressor(agressor);
        setObsText(agressor.observacoes || '');
        setShowModal(true);
    };

    const handleSaveObs = async () => {
        if (!selectedAgressor) return;
        setIsSaving(true);
        const { error } = await supabase
            .from('agressores')
            .update({ observacoes: obsText })
            .eq('id', selectedAgressor.id);

        setIsSaving(false);
        if (!error) {
            setAgressores(agressores.map(a => a.id === selectedAgressor.id ? { ...a, observacoes: obsText } : a));
            setShowModal(false);
            alert('Observações atualizadas com sucesso!');
        } else {
            alert('Erro ao atualizar observações.');
        }
    };

    useEffect(() => {
        fetchAgressores();
    }, [selectedCityId]);

    const fetchAgressores = async () => {
        setLoading(true);
        let query = supabase
            .from('agressores')
            .select('*, assistidas(nome_completo)')
            .order('created_at', { ascending: false });

        if (isMaster() && selectedCityId) {
            query = query.eq('cidade_id', selectedCityId);
        } else if (!isMaster() && profile?.cidade_id) {
            query = query.eq('cidade_id', profile.cidade_id);
        }

        const { data, error } = await query;
        if (!error && data) {
            setAgressores(data);
        }
        setLoading(false);
    };

    const filteredAgressores = agressores.filter(a =>
        (a.nome_completo || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
        (a.cpf || '').includes(searchTerm)
    );

    return (
        <>
            <div className="header">
                <h1 className="header-title">Agressores</h1>
            </div>
            <div className="page-content">
                <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                        <h2 className="page-title">Registro de Agressores</h2>
                        <p className="page-description">Consulta e monitoramento de agressores vinculados às assistidas, com foco em medidas restritivas.</p>
                    </div>
                </div>

                <div className="card" style={{ marginBottom: '1.5rem' }}>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                        <div style={{ position: 'relative' }}>
                            <Search size={18} style={{ position: 'absolute', left: '1rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                            <input
                                type="text"
                                className="form-input"
                                placeholder="Buscar agressor por nome ou CPF..."
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                style={{ paddingLeft: '2.5rem' }}
                            />
                        </div>
                    </div>
                </div>

                {loading ? (
                    <div className="card">Carregando agressores...</div>
                ) : filteredAgressores.length === 0 ? (
                    <div className="card">
                        <div className="empty-state">
                            <Shield size={48} className="empty-state-icon" />
                            <div className="empty-state-title">Nenhum agressor cadastrado</div>
                            <div className="empty-state-text">
                                {searchTerm ? 'Nenhum resultado encontrado para a busca.' : 'Os agressores são vinculados às assistidas durante o cadastro e aparecerão aqui automaticamente.'}
                            </div>
                        </div>
                    </div>
                ) : (
                    <ResponsiveDataTable
                        mobileCards={
                            <div className="mobile-expandable-list">
                                {filteredAgressores.map((agressor) => (
                                    <MobileExpandableCard
                                        key={agressor.id}
                                        title={agressor.nome_completo || 'Agressor sem nome'}
                                        subtitle={`Vinculado a ${agressor.assistidas?.nome_completo || 'assistida desconhecida'}`}
                                        status={agressor.nivel_risco === 'alto' ? (
                                            <span className="badge badge-danger"><AlertTriangle size={12} /> ALTO</span>
                                        ) : agressor.nivel_risco === 'medio' ? (
                                            <span className="badge badge-warning">MÉDIO</span>
                                        ) : (
                                            <span className="badge badge-neutral">BAIXO</span>
                                        )}
                                        primaryInfo={[
                                            { label: 'CPF', value: agressor.cpf || '-' },
                                            { label: 'Restrição', value: `${agressor.distancia_minima_restricao_metros || 0}m` },
                                        ]}
                                        expandedInfo={[
                                            { label: 'Assistida vinculada', value: agressor.assistidas?.nome_completo || 'Desconhecida' },
                                            { label: 'Observações', value: agressor.observacoes || '-' },
                                        ]}
                                        actions={[
                                            { label: 'Editar observações', onClick: () => handleOpenModal(agressor), primary: true, icon: <Edit2 size={16} /> },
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
                                        <th>Agressor</th>
                                        <th>Assistida Vinculada</th>
                                        <th>Risco</th>
                                        <th>Restrição (m)</th>
                                        <th>Observações</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredAgressores.map(agressor => (
                                        <tr key={agressor.id} onClick={() => handleOpenModal(agressor)} style={{ cursor: 'pointer' }} className="hover:bg-gray-50 dark:hover:bg-gray-800">
                                            <td>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                                    {agressor.foto_url ? (
                                                        <img src={agressor.foto_url} alt="Agressor" style={{ width: 40, height: 40, borderRadius: '50%', objectFit: 'cover' }} />
                                                    ) : (
                                                        <div style={{ width: 40, height: 40, borderRadius: '50%', background: 'var(--bg-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>
                                                            <Fingerprint size={20} />
                                                        </div>
                                                    )}
                                                    <div>
                                                        <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{agressor.nome_completo}</div>
                                                        <div style={{ fontSize: 'var(--font-size-xs)', color: 'var(--text-muted)' }}>{agressor.cpf}</div>
                                                    </div>
                                                </div>
                                            </td>
                                            <td>
                                                <span style={{ fontWeight: 500 }}>{agressor.assistidas?.nome_completo || 'Desconhecida'}</span>
                                            </td>
                                            <td>
                                                {agressor.nivel_risco === 'alto' ? (
                                                    <span className="badge badge-danger"><AlertTriangle size={12} /> ALTO</span>
                                                ) : agressor.nivel_risco === 'medio' ? (
                                                    <span className="badge badge-warning">MÉDIO</span>
                                                ) : (
                                                    <span className="badge badge-neutral">BAIXO</span>
                                                )}
                                            </td>
                                            <td>
                                                {agressor.distancia_minima_restricao_metros}m
                                            </td>
                                            <td style={{ maxWidth: '200px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{agressor.observacoes || '-'}</span>
                                                    <button className="btn btn-ghost btn-icon" onClick={(e) => { e.stopPropagation(); handleOpenModal(agressor); }}>
                                                        <Edit2 size={14} />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </ResponsiveDataTable>
                )}
            </div>

            {/* Modal de Detalhes e Observações */}
            {
                showModal && selectedAgressor && (
                    <div className="modal-overlay" onClick={() => setShowModal(false)}>
                        <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 500 }}>
                            <div className="modal-header">
                                <h2 className="modal-title">Detalhes do Agressor</h2>
                                <button className="btn btn-ghost btn-icon" onClick={() => setShowModal(false)}>
                                    <X size={18} />
                                </button>
                            </div>
                            <div className="modal-body">
                                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '1.5rem' }}>
                                    {selectedAgressor.foto_url ? (
                                        <img src={selectedAgressor.foto_url} alt="Agressor" style={{ width: 64, height: 64, borderRadius: 'var(--radius-md)', objectFit: 'cover' }} />
                                    ) : (
                                        <div style={{ width: 64, height: 64, background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>
                                            <Fingerprint size={24} />
                                        </div>
                                    )}
                                    <div>
                                        <div style={{ fontWeight: 700, fontSize: '1.1rem' }}>{selectedAgressor.nome_completo}</div>
                                        <div className="text-sm text-muted">{selectedAgressor.cpf}</div>
                                    </div>
                                </div>

                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1.5rem', background: 'var(--bg-tertiary)', padding: '1rem', borderRadius: 'var(--radius-md)' }}>
                                    <div>
                                        <div className="text-xs text-muted mb-1">Assistida Vinculada</div>
                                        <div className="font-semibold">{selectedAgressor.assistidas?.nome_completo || 'Desconhecida'}</div>
                                    </div>
                                    <div>
                                        <div className="text-xs text-muted mb-1">Nível de Risco</div>
                                        <span className={`badge badge-${selectedAgressor.nivel_risco === 'alto' ? 'danger' : selectedAgressor.nivel_risco === 'medio' ? 'warning' : 'neutral'}`}>
                                            {selectedAgressor.nivel_risco.toUpperCase()}
                                        </span>
                                    </div>
                                    <div>
                                        <div className="text-xs text-muted mb-1">Distância Restrição</div>
                                        <div className="font-semibold">{selectedAgressor.distancia_minima_restricao_metros} metros</div>
                                    </div>
                                </div>

                                <div className="form-group">
                                    <label className="form-label">Observações & Anotações</label>
                                    <textarea
                                        className="form-input"
                                        style={{ minHeight: '120px', resize: 'vertical' }}
                                        placeholder="Digite as anotações sobre este agressor..."
                                        value={obsText}
                                        onChange={(e) => setObsText(e.target.value)}
                                    />
                                </div>

                                <button
                                    className="btn btn-primary"
                                    style={{ width: '100%', justifyContent: 'center', marginTop: '1rem' }}
                                    disabled={isSaving}
                                    onClick={handleSaveObs}
                                >
                                    <Save size={18} />
                                    {isSaving ? 'Salvando...' : 'Atualizar Observações'}
                                </button>
                            </div>
                        </div>
                    </div>
                )
            }
        </>
    );
}

