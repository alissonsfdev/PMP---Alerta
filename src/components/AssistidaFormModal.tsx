import { useState, useEffect } from 'react';
import { Shield, MapPin, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { supabaseAdmin } from '../lib/adminClient';
import { maskCPF, maskPhone } from '../utils/masks';
import useAuthStore from '../store/authStore';

interface AssistidaFormModalProps {
    assistidaId: string | null;
    onClose: () => void;
    onSave: () => void;
}

export default function AssistidaFormModal({ assistidaId, onClose, onSave }: AssistidaFormModalProps) {
    const { profile, selectedCityId, isMaster } = useAuthStore();
    const [isLoading, setIsLoading] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [isLocating, setIsLocating] = useState(false);

    // Form States
    const [nome, setNome] = useState('');
    const [cpf, setCpf] = useState('');
    const [telefone, setTelefone] = useState('');
    const [endereco, setEndereco] = useState('');
    const [email, setEmail] = useState('');
    const [senha, setSenha] = useState('');
    const [lat, setLat] = useState('');
    const [lng, setLng] = useState('');
    const [medidaInicio, setMedidaInicio] = useState('');
    const [medidaFim, setMedidaFim] = useState('');
    const [medidaIndeterminada, setMedidaIndeterminada] = useState(false);
    const [nivelRisco, setNivelRisco] = useState('baixo');

    // Agressor States
    const [agressorNome, setAgressorNome] = useState('');
    const [agressorCpf, setAgressorCpf] = useState('');
    const [agressorDistancia, setAgressorDistancia] = useState('');
    const [agressorObs, setAgressorObs] = useState('');

    const [cidades, setCidades] = useState<any[]>([]);
    const [selectedFormCityId, setSelectedFormCityId] = useState<string>('');

    useEffect(() => {
        if (isMaster()) {
            supabase.from('cidades').select('id, nome, estado').order('nome').then(({ data }) => {
                if (data) setCidades(data);
            });
        }

        if (assistidaId) {
            fetchAssistidaData();
        } else {
            // New assistida defaults
            if (isMaster() && selectedCityId) setSelectedFormCityId(selectedCityId);
        }
    }, [assistidaId]);

    const fetchAssistidaData = async () => {
        setIsLoading(true);
        try {
            const { data: a, error } = await supabase
                .from('assistidas')
                .select('*, agressores(*)')
                .eq('id', assistidaId)
                .single();

            if (a) {
                setNome(a.nome_completo);
                setCpf(maskCPF(a.cpf));
                setTelefone(maskPhone(a.telefone || ''));
                setEndereco(a.endereco);
                setLat(a.latitude_residencia?.toString() || '');
                setLng(a.longitude_residencia?.toString() || '');
                setMedidaInicio(a.medida_inicio ? a.medida_inicio.split('T')[0] : '');
                setMedidaFim(a.medida_fim ? a.medida_fim.split('T')[0] : '');
                setMedidaIndeterminada(a.medida_indeterminada);
                setSelectedFormCityId(a.cidade_id);

                if (a.agressores && a.agressores.length > 0) {
                    const ag = a.agressores[0];
                    setAgressorNome(ag.nome_completo || '');
                    setAgressorCpf(ag.cpf ? maskCPF(ag.cpf) : '');
                    setAgressorDistancia(ag.distancia_minima_restricao_metros?.toString() || '');
                    setAgressorObs(ag.observacoes || '');
                    setNivelRisco(ag.nivel_risco || 'baixo');
                }
            }
        } catch (err) {
            console.error(err);
        } finally {
            setIsLoading(false);
        }
    };

    const handleGetLocation = () => {
        setIsLocating(true);
        if ('geolocation' in navigator) {
            navigator.geolocation.getCurrentPosition(
                (position) => {
                    setLat(position.coords.latitude.toFixed(6));
                    setLng(position.coords.longitude.toFixed(6));
                    setIsLocating(false);
                },
                () => {
                    alert('Erro ao obter localização');
                    setIsLocating(false);
                }
            );
        }
    };

    const handleSave = async () => {
        if (!nome || !cpf || !lat || !lng || !endereco || !medidaInicio) {
            alert('Preencha os campos obrigatórios.');
            return;
        }

        setIsSaving(true);
        try {
            const finalCityId = isMaster() ? selectedFormCityId : profile?.cidade_id;

            const assistidaData = {
                nome_completo: nome,
                cpf: cpf.replace(/\D/g, ''),
                telefone: telefone.replace(/\D/g, ''),
                endereco,
                latitude_residencia: parseFloat(lat),
                longitude_residencia: parseFloat(lng),
                medida_inicio: medidaInicio,
                medida_fim: medidaIndeterminada ? null : (medidaFim || null),
                medida_indeterminada: medidaIndeterminada,
                cidade_id: finalCityId,
            };

            if (assistidaId) {
                await supabase.from('assistidas').update(assistidaData).eq('id', assistidaId);

                // Update agressor
                const { data: ag } = await supabase.from('agressores').select('id').eq('assistida_id', assistidaId).maybeSingle();
                const agData = {
                    nome_completo: agressorNome || null,
                    cpf: agressorCpf ? agressorCpf.replace(/\D/g, '') : null,
                    distancia_minima_restricao_metros: parseInt(agressorDistancia) || null,
                    observacoes: agressorObs || null,
                    nivel_risco: nivelRisco,
                    cidade_id: finalCityId
                };

                if (ag) {
                    await supabase.from('agressores').update(agData).eq('id', ag.id);
                } else {
                    await supabase.from('agressores').insert({ ...agData, assistida_id: assistidaId, possui_medida_restritiva: true });
                }
            } else {
                // Simplified Create (mostly used for Dashboard editing in this context but keeping structure)
                // In a real app we'd need auth creation here too as in AssistitasPage
                alert("Criação de nova assistida deve ser feita na página de Assistidas.");
            }

            onSave();
            onClose();
        } catch (err: any) {
            alert('Erro ao salvar: ' + err.message);
        } finally {
            setIsSaving(false);
        }
    };

    if (isLoading) return null;

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 600 }}>
                <div className="modal-header">
                    <h2 className="modal-title">{assistidaId ? 'Editar Assistida' : 'Nova Assistida'}</h2>
                    <button className="btn btn-ghost btn-icon" onClick={onClose}>✕</button>
                </div>
                <div className="modal-body">
                    {isMaster() && (
                        <div className="form-group">
                            <label className="form-label">Cidade</label>
                            <select className="form-input" value={selectedFormCityId} onChange={e => setSelectedFormCityId(e.target.value)}>
                                {cidades.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
                            </select>
                        </div>
                    )}
                    <div className="form-group">
                        <label className="form-label">Nome Completo</label>
                        <input className="form-input" value={nome} onChange={e => setNome(e.target.value)} />
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                        <div className="form-group">
                            <label className="form-label">CPF</label>
                            <input className="form-input" value={cpf} onChange={e => setCpf(maskCPF(e.target.value))} />
                        </div>
                        <div className="form-group">
                            <label className="form-label">Telefone</label>
                            <input className="form-input" value={telefone} onChange={e => setTelefone(maskPhone(e.target.value))} />
                        </div>
                    </div>
                    <div className="form-group">
                        <label className="form-label">Endereço</label>
                        <input className="form-input" value={endereco} onChange={e => setEndereco(e.target.value)} />
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                        <div className="form-group">
                            <label className="form-label">Latitude</label>
                            <input className="form-input" type="number" step="0.000001" value={lat} onChange={e => setLat(e.target.value)} />
                        </div>
                        <div className="form-group">
                            <label className="form-label">Longitude</label>
                            <input className="form-input" type="number" step="0.000001" value={lng} onChange={e => setLng(e.target.value)} />
                        </div>
                    </div>
                    <button type="button" className="btn btn-secondary w-full" onClick={handleGetLocation} disabled={isLocating} style={{ marginBottom: '1rem' }}>
                        <MapPin size={16} /> Capturar Coordenadas Atuais
                    </button>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                        <div className="form-group">
                            <label className="form-label">Início da Medida</label>
                            <input className="form-input" type="date" value={medidaInicio} onChange={e => setMedidaInicio(e.target.value)} />
                        </div>
                        <div className="form-group">
                            <label className="form-label">Fim da Medida</label>
                            <input className="form-input" type="date" value={medidaFim} onChange={e => setMedidaFim(e.target.value)} disabled={medidaIndeterminada} />
                        </div>
                    </div>
                    <div className="form-group">
                        <label className="flex items-center gap-2">
                            <input type="checkbox" checked={medidaIndeterminada} onChange={e => setMedidaIndeterminada(e.target.checked)} />
                            <span className="text-sm text-muted">Prazo Indeterminado</span>
                        </label>
                    </div>
                    <div className="form-group">
                        <label className="form-label">Nível de Risco</label>
                        <select className="form-input" value={nivelRisco} onChange={e => setNivelRisco(e.target.value)}>
                            <option value="baixo">Baixo</option>
                            <option value="medio">Médio</option>
                            <option value="alto">Alto</option>
                            <option value="critico">Crítico</option>
                        </select>
                    </div>

                    <hr style={{ margin: '1.5rem 0', borderColor: 'var(--border-color)' }} />
                    <h3 style={{ fontSize: '1rem', fontWeight: 600, color: 'var(--danger-500)', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <Shield size={18} /> Dados do Agressor
                    </h3>
                    <div className="form-group">
                        <label className="form-label">Nome (Agressor)</label>
                        <input className="form-input" value={agressorNome} onChange={e => setAgressorNome(e.target.value)} />
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                        <div className="form-group">
                            <label className="form-label">CPF (Agressor)</label>
                            <input className="form-input" value={agressorCpf} onChange={e => setAgressorCpf(maskCPF(e.target.value))} />
                        </div>
                        <div className="form-group">
                            <label className="form-label">Distância Limite (m)</label>
                            <input className="form-input" type="number" value={agressorDistancia} onChange={e => setAgressorDistancia(e.target.value)} />
                        </div>
                    </div>
                    <div className="form-group">
                        <label className="form-label">Observações (Agressor)</label>
                        <textarea className="form-input" rows={2} value={agressorObs} onChange={e => setAgressorObs(e.target.value)} />
                    </div>
                </div>
                <div className="modal-footer">
                    <button className="btn btn-secondary" onClick={onClose} disabled={isSaving}>Cancelar</button>
                    <button className="btn btn-primary" onClick={handleSave} disabled={isSaving}>{isSaving ? 'Salvando...' : 'Salvar Alterações'}</button>
                </div>
            </div>
        </div>
    );
}
