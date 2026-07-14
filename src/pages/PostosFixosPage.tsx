import { useEffect, useState } from 'react';
import { Building2, Mail, KeyRound, MapPin, Plus, Trash2, X, School, Hospital, HeartPulse, Landmark, LocateFixed } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { adminCreateUser, adminDeleteUser } from '../lib/adminApi';
import useAuthStore from '../store/authStore';
import { MobileExpandableCard, ResponsiveDataTable } from '../components/responsive';

type PostoTipo = 'escola' | 'hospital' | 'posto_saude' | 'predio_publico';

interface PostoFixoRow {
    id: string;
    usuario_id: string | null;
    nome: string;
    email: string;
    tipo: PostoTipo;
    latitude: number;
    longitude: number;
    ativo: boolean;
    cidades?: { nome: string } | null;
}

const tipoLabel: Record<PostoTipo, string> = {
    escola: 'Escola',
    hospital: 'Hospital',
    posto_saude: 'Posto de Saúde',
    predio_publico: 'Prédio Público',
};

function TipoIcon({ tipo, size = 16 }: { tipo: PostoTipo; size?: number }) {
    if (tipo === 'escola') return <School size={size} />;
    if (tipo === 'hospital') return <Hospital size={size} />;
    if (tipo === 'posto_saude') return <HeartPulse size={size} />;
    return <Landmark size={size} />;
}

export default function PostosFixosPage() {
    const { profile, selectedCityId, isMaster } = useAuthStore();
    const [postos, setPostos] = useState<PostoFixoRow[]>([]);
    const [cidades, setCidades] = useState<Array<{ id: string; nome: string }>>([]);
    const [showModal, setShowModal] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [nome, setNome] = useState('');
    const [email, setEmail] = useState('');
    const [senha, setSenha] = useState('');
    const [tipo, setTipo] = useState<PostoTipo>('escola');
    const [latitude, setLatitude] = useState('');
    const [longitude, setLongitude] = useState('');
    const [cidadeId, setCidadeId] = useState(profile?.cidade_id || '');
    const [isCapturingCoords, setIsCapturingCoords] = useState(false);

    useEffect(() => {
        if (isMaster()) {
            void fetchCidades();
        }
    }, [isMaster]);

    useEffect(() => {
        void fetchPostos();
    }, [selectedCityId, profile?.cidade_id]);

    const fetchCidades = async () => {
        const { data } = await supabase.from('cidades').select('id, nome').order('nome');
        if (data) setCidades(data);
    };

    const fetchPostos = async () => {
        let query = supabase
            .from('postos_fixos')
            .select('id, usuario_id, nome, email, tipo, latitude, longitude, ativo, cidades(nome)')
            .order('created_at', { ascending: false });

        if (selectedCityId) {
            query = query.eq('cidade_id', selectedCityId);
        } else if (!isMaster() && profile?.cidade_id) {
            query = query.eq('cidade_id', profile.cidade_id);
        }

        const { data, error } = await query;
        if (!error && data) {
            const mapped = (data as Array<any>).map((row) => ({
                id: row.id as string,
                usuario_id: row.usuario_id as string | null,
                nome: row.nome as string,
                email: row.email as string,
                tipo: row.tipo as PostoTipo,
                latitude: Number(row.latitude),
                longitude: Number(row.longitude),
                ativo: Boolean(row.ativo),
                cidades: Array.isArray(row.cidades) ? (row.cidades[0] ?? null) : (row.cidades ?? null),
            })) as PostoFixoRow[];
            setPostos(mapped);
        }
    };

    const resetForm = () => {
        setNome('');
        setEmail('');
        setSenha('');
        setTipo('escola');
        setLatitude('');
        setLongitude('');
    };

    const handleCreatePosto = async () => {
        if (!nome || !email || !senha || !latitude || !longitude) {
            alert('Preencha nome, email, senha, latitude e longitude.');
            return;
        }
        if (senha.length < 8) {
            alert('A senha deve ter no mínimo 8 caracteres.');
            return;
        }

        const lat = Number(latitude);
        const lng = Number(longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
            alert('Latitude/longitude inválidas.');
            return;
        }

        const targetCidadeId = isMaster() ? (cidadeId || null) : profile?.cidade_id;
        if (!targetCidadeId) {
            alert('Selecione uma cidade para o posto fixo.');
            return;
        }

        setIsSaving(true);
        let newUserId: string | null = null;

        try {
            const created = await adminCreateUser({
                email,
                password: senha,
                nome,
                role: 'posto_fixo',
                cidade_id: targetCidadeId,
            });

            if (!created.success || !created.user?.id) {
                throw new Error(created.error || 'Falha ao criar usuário do posto');
            }
            newUserId = created.user.id;

            const { error: tipoError } = await supabase
                .from('usuarios')
                .update({ tipo: 'posto_fixo' })
                .eq('id', newUserId);

            if (tipoError) {
                console.warn('Não foi possível ajustar tipo para posto_fixo via cliente:', tipoError.message);
            }

            const { error: insertError } = await supabase.from('postos_fixos').insert({
                usuario_id: newUserId,
                cidade_id: targetCidadeId,
                nome,
                email,
                tipo,
                latitude: lat,
                longitude: lng,
                ativo: true,
            });

            if (insertError) {
                throw insertError;
            }

            alert('Posto fixo cadastrado com sucesso.');
            setShowModal(false);
            resetForm();
            await fetchPostos();
        } catch (error: any) {
            if (newUserId) {
                await adminDeleteUser(newUserId);
            }
            alert(error?.message || 'Erro ao cadastrar posto fixo.');
        } finally {
            setIsSaving(false);
        }
    };

    const handleDeletePosto = async (posto: PostoFixoRow) => {
        if (!window.confirm('Deseja remover este posto fixo?')) return;
        try {
            if (posto.usuario_id) {
                const userDelete = await adminDeleteUser(posto.usuario_id);
                if (!userDelete.success) {
                    throw new Error(userDelete.error || 'Falha ao remover usuário do posto');
                }
            } else {
                const { error } = await supabase.from('postos_fixos').delete().eq('id', posto.id);
                if (error) throw error;
            }
            await fetchPostos();
        } catch (error: any) {
            alert(error?.message || 'Erro ao remover posto fixo.');
        }
    };

    const handleCaptureCoordinates = () => {
        if (!navigator.geolocation) {
            alert('Geolocalização não suportada neste navegador.');
            return;
        }

        setIsCapturingCoords(true);
        navigator.geolocation.getCurrentPosition(
            (position) => {
                setLatitude(position.coords.latitude.toFixed(6));
                setLongitude(position.coords.longitude.toFixed(6));
                setIsCapturingCoords(false);
            },
            (error) => {
                setIsCapturingCoords(false);
                if (error.code === error.PERMISSION_DENIED) {
                    alert('Permissão de localização negada.');
                    return;
                }
                if (error.code === error.POSITION_UNAVAILABLE) {
                    alert('Localização indisponível no momento.');
                    return;
                }
                if (error.code === error.TIMEOUT) {
                    alert('Tempo esgotado ao capturar localização.');
                    return;
                }
                alert('Não foi possível capturar as coordenadas.');
            },
            {
                enableHighAccuracy: true,
                timeout: 15000,
                maximumAge: 0,
            },
        );
    };

    return (
        <div className="fade-in">
            <div className="header">
                <div>
                    <h1 className="header-title">Postos Fixos</h1>
                    <p className="text-muted text-sm mt-1">Cadastro de escolas, hospitais, postos de saúde e prédios públicos.</p>
                </div>
                <div className="header-actions">
                    <button className="btn btn-primary" onClick={() => setShowModal(true)}>
                        <Plus size={18} />
                        Novo Posto Fixo
                    </button>
                </div>
            </div>

            <ResponsiveDataTable
                className="mt-6"
                mobileCards={
                    postos.length === 0 ? (
                        <div className="card text-center text-muted">Nenhum posto fixo cadastrado.</div>
                    ) : (
                        <div className="mobile-expandable-list">
                            {postos.map((posto) => (
                                <MobileExpandableCard
                                    key={posto.id}
                                    title={posto.nome}
                                    subtitle={posto.email}
                                    status={
                                        <span className="badge badge-primary">
                                            <TipoIcon tipo={posto.tipo} size={14} />
                                            {tipoLabel[posto.tipo]}
                                        </span>
                                    }
                                    primaryInfo={[
                                        { label: 'Cidade', value: posto.cidades?.nome || 'N/A' },
                                        { label: 'Coordenadas', value: `${posto.latitude.toFixed(5)}, ${posto.longitude.toFixed(5)}` },
                                    ]}
                                    expandedInfo={[
                                        { label: 'Email', value: posto.email },
                                        { label: 'Tipo', value: tipoLabel[posto.tipo] },
                                        { label: 'Cidade', value: posto.cidades?.nome || 'N/A' },
                                        { label: 'Latitude', value: posto.latitude.toFixed(6) },
                                        { label: 'Longitude', value: posto.longitude.toFixed(6) },
                                    ]}
                                    actions={[
                                        { label: 'Excluir posto', onClick: () => handleDeletePosto(posto), primary: true, destructive: true, icon: <Trash2 size={16} /> },
                                    ]}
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
                            <th>Tipo</th>
                            <th>Cidade</th>
                            <th>Coordenadas</th>
                            <th className="text-right">Ações</th>
                        </tr>
                    </thead>
                    <tbody>
                        {postos.map((posto) => (
                            <tr key={posto.id}>
                                <td className="font-medium">{posto.nome}</td>
                                <td>{posto.email}</td>
                                <td>
                                    <span className="badge badge-primary" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                        <TipoIcon tipo={posto.tipo} size={14} />
                                        {tipoLabel[posto.tipo]}
                                    </span>
                                </td>
                                <td>{posto.cidades?.nome || 'N/A'}</td>
                                <td>{posto.latitude.toFixed(5)}, {posto.longitude.toFixed(5)}</td>
                                <td className="text-right">
                                    <button className="btn btn-ghost" title="Excluir" onClick={() => handleDeletePosto(posto)}>
                                        <Trash2 size={18} className="text-danger" />
                                    </button>
                                </td>
                            </tr>
                        ))}
                        {postos.length === 0 && (
                            <tr>
                                <td colSpan={6} className="text-center py-8 text-muted">
                                    Nenhum posto fixo cadastrado.
                                </td>
                            </tr>
                        )}
                    </tbody>
                    </table>
                </div>
            </ResponsiveDataTable>

            {showModal && (
                <div className="modal-overlay" onClick={() => setShowModal(false)}>
                    <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 520 }}>
                        <div className="modal-header">
                            <h2 className="modal-title">Novo Posto Fixo</h2>
                            <button className="btn btn-ghost btn-icon" onClick={() => setShowModal(false)}>
                                <X size={18} />
                            </button>
                        </div>
                        <div className="modal-body">
                            <div className="form-group">
                                <label className="form-label">Nome do Posto</label>
                                <div className="input-with-icon">
                                    <Building2 className="input-icon" size={18} />
                                    <input className="form-input" value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex: Escola Municipal Centro" />
                                </div>
                            </div>
                            <div className="form-group">
                                <label className="form-label">Email</label>
                                <div className="input-with-icon">
                                    <Mail className="input-icon" size={18} />
                                    <input className="form-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="posto@cidade.gov.br" />
                                </div>
                            </div>
                            <div className="form-group">
                                <label className="form-label">Senha</label>
                                <div className="input-with-icon">
                                    <KeyRound className="input-icon" size={18} />
                                    <input className="form-input" type="text" value={senha} onChange={(e) => setSenha(e.target.value)} placeholder="Mínimo 8 caracteres" />
                                </div>
                            </div>
                            <div className="form-group">
                                <label className="form-label">Tipo</label>
                                <select className="form-input form-select" value={tipo} onChange={(e) => setTipo(e.target.value as PostoTipo)}>
                                    <option value="escola">Escola</option>
                                    <option value="hospital">Hospital</option>
                                    <option value="posto_saude">Posto de Saúde</option>
                                    <option value="predio_publico">Prédio Público</option>
                                </select>
                            </div>
                            {isMaster() && (
                                <div className="form-group">
                                    <label className="form-label">Cidade</label>
                                    <select className="form-input form-select" value={cidadeId} onChange={(e) => setCidadeId(e.target.value)}>
                                        <option value="">Selecione...</option>
                                        {cidades.map((c) => (
                                            <option key={c.id} value={c.id}>{c.nome}</option>
                                        ))}
                                    </select>
                                </div>
                            )}
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                                <div className="form-group">
                                    <label className="form-label">Latitude</label>
                                    <div className="input-with-icon">
                                        <MapPin className="input-icon" size={18} />
                                        <input className="form-input" value={latitude} onChange={(e) => setLatitude(e.target.value)} placeholder="-9.6658" />
                                    </div>
                                </div>
                                <div className="form-group">
                                    <label className="form-label">Longitude</label>
                                    <div className="input-with-icon">
                                        <MapPin className="input-icon" size={18} />
                                        <input className="form-input" value={longitude} onChange={(e) => setLongitude(e.target.value)} placeholder="-35.7350" />
                                    </div>
                                </div>
                            </div>
                            <div className="form-group" style={{ marginBottom: 0 }}>
                                <button
                                    className="btn btn-secondary"
                                    type="button"
                                    onClick={handleCaptureCoordinates}
                                    disabled={isCapturingCoords}
                                    style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}
                                >
                                    <LocateFixed size={16} />
                                    {isCapturingCoords ? 'Capturando coordenadas...' : 'Capturar coordenadas atuais'}
                                </button>
                            </div>
                        </div>
                        <div className="modal-footer">
                            <button className="btn btn-secondary" onClick={() => setShowModal(false)} disabled={isSaving}>Cancelar</button>
                            <button className="btn btn-primary" onClick={handleCreatePosto} disabled={isSaving}>
                                {isSaving ? 'Cadastrando...' : 'Cadastrar'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
