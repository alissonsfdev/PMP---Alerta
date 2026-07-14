import { useState, useEffect } from 'react';

import { useNavigate } from 'react-router-dom';

import {

    Plus,

    Search,

    Filter,

    Phone,

    MapPin,

    Calendar,

    Edit2,

    ChevronLeft,

    ChevronRight,

    Navigation,

    X,

    Shield,

    Clock,

    ExternalLink,

    Route,

    AlertCircle,

    Car,

    Save,

    UserX,

    Trash2,

    FileText,

} from 'lucide-react';

import { maskCPF, maskPhone } from '../utils/masks';

import { supabase } from '../lib/supabase';

import { adminCreateUser, adminDeleteUser } from '../lib/adminApi';

import useAuthStore from '../store/authStore';

import { useCityBlock } from '../hooks/useCityBlock';
import { MobileExpandableCard, ResponsiveDataTable } from '../components/responsive';



interface AssistidaRow {

    id: string;

    nome_completo: string;

    cpf: string;

    telefone: string;

    endereco: string;

    latitude: number;

    longitude: number;

    medida_inicio: string;

    medida_fim: string | null;

    medida_indeterminada: boolean;

    ativa: boolean;

    nivel_risco: 'baixo' | 'medio' | 'alto' | 'critico';

    ultima_visita?: string;

    observacoes?: string;

    cidade_id: string;

    usuario_id?: string;

    email?: string;

}



export default function AssistitasPage() {

    const navigate = useNavigate();

    const { profile, selectedCityId, isMaster, isCoordenador } = useAuthStore();

    const { isCityBlocked, blockMessage, checkBlock } = useCityBlock();

    const [search, setSearch] = useState('');

    const [filterStatus, setFilterStatus] = useState<'todas' | 'ativas' | 'inativas'>('todas');

    const [showModal, setShowModal] = useState(false);

    const [editingId, setEditingId] = useState<string | null>(null);



    // States for detail modal

    const [selectedAssistida, setSelectedAssistida] = useState<AssistidaRow | null>(null);

    const [showDetailModal, setShowDetailModal] = useState(false);

    const [detailTab, setDetailTab] = useState<'info' | 'sos' | 'patrulhas' | 'agressor' | 'notas'>('info');

    const [detalhesSos, setDetalhesSos] = useState<any[]>([]);

    const [detalhesRondas, setDetalhesRondas] = useState<any[]>([]);

    const [detalhesAgressor, setDetalhesAgressor] = useState<any>(null);

    const [obsAssistida, setObsAssistida] = useState('');

    const [isSavingObs, setIsSavingObs] = useState(false);



    useEffect(() => {

        if (selectedAssistida && showDetailModal) {

            setDetailTab('info');

            setObsAssistida(selectedAssistida.observacoes || '');



            supabase.from('alertas_sos').select('*').eq('assistida_id', selectedAssistida.id).order('created_at', { ascending: false })

                .then(({ data }) => setDetalhesSos(data || []));



            supabase.from('checkins_ronda').select('*').eq('assistida_id', selectedAssistida.id).order('created_at', { ascending: false })

                .then(({ data }) => setDetalhesRondas(data || []));



            supabase.from('agressores').select('*').eq('assistida_id', selectedAssistida.id).limit(1).maybeSingle()

                .then(({ data }) => setDetalhesAgressor(data || null));

        }

    }, [selectedAssistida, showDetailModal]);



    const handleSaveObservacoes = async () => {

        if (!selectedAssistida) return;

        setIsSavingObs(true);

        const { error } = await supabase.from('assistidas').update({ observacoes: obsAssistida }).eq('id', selectedAssistida.id);

        setIsSavingObs(false);

        if (!error) {

            const updatedList = assistidas.map(a => a.id === selectedAssistida.id ? { ...a, observacoes: obsAssistida } : a);

            setAssistidas(updatedList);

            setSelectedAssistida({ ...selectedAssistida, observacoes: obsAssistida });

            alert('Anotações salvas com sucesso!');

        } else {

            alert('Erro ao salvar anotações.');

        }

    };



    // Assistida Form States

    const [nome, setNome] = useState('');

    const [cpf, setCpf] = useState('');

    const [telefone, setTelefone] = useState('');

    const [endereco, setEndereco] = useState('');

    const [email, setEmail] = useState('');

    const [senha, setSenha] = useState('');

    const [fotoAssistida, setFotoAssistida] = useState<File | null>(null);

    const [lat, setLat] = useState('');

    const [lng, setLng] = useState('');

    const [medidaInicio, setMedidaInicio] = useState('');

    const [medidaFim, setMedidaFim] = useState('');

    const [medidaIndeterminada, setMedidaIndeterminada] = useState(false);

    const [nivelRisco, setNivelRisco] = useState('baixo');



    // Agressor Form States

    const [agressorNome, setAgressorNome] = useState('');

    const [agressorCpf, setAgressorCpf] = useState('');

    const [agressorFoto, setAgressorFoto] = useState<File | null>(null);

    const [agressorDistancia, setAgressorDistancia] = useState('');

    const [agressorObs, setAgressorObs] = useState('');



    const [isLocating, setIsLocating] = useState(false);

    const [isSaving, setIsSaving] = useState(false);



    // Ready to fetch from Supabase.

    const [assistidas, setAssistidas] = useState<AssistidaRow[]>([]);

    const [cidades, setCidades] = useState<any[]>([]);

    const [selectedFormCityId, setSelectedFormCityId] = useState<string>('');



    useEffect(() => {

        if (isMaster() || isCoordenador()) {

            supabase.from('cidades').select('id, nome, estado').order('nome').then(({ data }) => {

                if (data) {

                    setCidades(data);

                    if (data.length > 0) {

                        setSelectedFormCityId(prev => prev || data[0].id);

                    }

                }

            });

        }

    }, [profile?.tipo]);



    useEffect(() => {

        fetchAssistidas();

    }, [selectedCityId]);



    const fetchAssistidas = async () => {

        let query = supabase
            .from('assistidas')
            .select('*, usuario:usuario_id(email), agressores(id, nivel_risco, possui_medida_restritiva)')
            .order('created_at', { ascending: false });

        if (isMaster() && selectedCityId) {

            query = query.eq('cidade_id', selectedCityId);

        } else if (!isMaster() && profile?.cidade_id) {

            query = query.eq('cidade_id', profile.cidade_id);

        }

        let { data, error } = await query;

        if (error) {

            let fallbackQuery = supabase

            .from('assistidas')

            .select('*, agressores(id, nivel_risco, possui_medida_restritiva)')

            .order('created_at', { ascending: false });
            if (isMaster() && selectedCityId) {

                fallbackQuery = fallbackQuery.eq('cidade_id', selectedCityId);

            } else if (!isMaster() && profile?.cidade_id) {

                fallbackQuery = fallbackQuery.eq('cidade_id', profile.cidade_id);

            }
            const fallbackResult = await fallbackQuery;
            data = fallbackResult.data;
            error = fallbackResult.error;
        }

        if (error) {

            console.error('Erro ao buscar assistidas', error);

        } else if (data) {

            const pickEmail = (usuario: any): string | undefined => {
                if (!usuario) return undefined;
                if (Array.isArray(usuario)) {
                    const first = usuario[0];
                    return first?.email || undefined;
                }
                return usuario.email || undefined;
            };

            const list: AssistidaRow[] = data.map((d: any) => ({

                id: d.id,

                nome_completo: d.nome_completo,

                cpf: d.cpf,

                telefone: d.telefone || '',

                endereco: d.endereco,

                latitude: d.latitude_residencia,

                longitude: d.longitude_residencia,

                medida_inicio: d.medida_inicio,

                medida_fim: d.medida_fim,

                medida_indeterminada: d.medida_indeterminada,

                ativa: d.ativa,

                nivel_risco: d.agressores && d.agressores.length > 0 ? d.agressores[0].nivel_risco : 'baixo',

                ultima_visita: d.updated_at,

                cidade_id: d.cidade_id,

                usuario_id: d.usuario_id,

                email: pickEmail(d.usuario),

            }));

            setAssistidas(list);

        }

    };



    const handleEditClick = async (a: AssistidaRow) => {

        setEditingId(a.id);

        setNome(a.nome_completo);

        setCpf(a.cpf);

        setTelefone(a.telefone || '');

        setEndereco(a.endereco);

        setLat(a.latitude?.toString() || '');

        setLng(a.longitude?.toString() || '');

        setMedidaInicio(a.medida_inicio ? a.medida_inicio.split('T')[0] : '');

        setMedidaFim(a.medida_fim ? a.medida_fim.split('T')[0] : '');

        setMedidaIndeterminada(a.medida_indeterminada);

        setNivelRisco(a.nivel_risco);



        setEmail('');

        setSenha('');

        setFotoAssistida(null);

        setAgressorFoto(null);



        if (isMaster()) {

            setSelectedFormCityId(a.cidade_id || '');

        }



        // Preencher dados do Agressor, se existir

        const { data: agData } = await supabase.from('agressores').select('*').eq('assistida_id', a.id).maybeSingle();

        if (agData) {

            setAgressorNome(agData.nome_completo || '');

            setAgressorCpf(agData.cpf || '');

            setAgressorDistancia(agData.distancia_minima_restricao_metros?.toString() || '');

            setAgressorObs(agData.observacoes || '');

        } else {

            setAgressorNome(''); setAgressorCpf(''); setAgressorDistancia(''); setAgressorObs('');

        }



        setShowModal(true);

    };



    const handleNewAssistidaClick = () => {

        setEditingId(null);

        setNome(''); setCpf(''); setTelefone(''); setEndereco(''); setFotoAssistida(null);

        setEmail(''); setSenha('');

        setLat(''); setLng(''); setMedidaInicio(''); setMedidaFim('');

        setMedidaIndeterminada(false); setAgressorNome(''); setAgressorCpf(''); setAgressorFoto(null);

        setAgressorDistancia(''); setAgressorObs(''); setNivelRisco('baixo');

        if (isMaster() && selectedCityId) {

            setSelectedFormCityId(selectedCityId);

        } else if (isMaster() && cidades.length > 0) {

            setSelectedFormCityId(cidades[0].id);

        }

        if (checkBlock()) return;

        setShowModal(true);

    };



    const handleDeleteAssistida = async (a: AssistidaRow) => {

        if (!window.confirm(`Atenção: deseja realmente APAGAR permanentemente a assistida "${a.nome_completo}"?`)) return;



        try {

            if (a.usuario_id) {

                // Delete user via Edge Function (server-side)

                const result = await adminDeleteUser(a.usuario_id);

                if (!result.success) {

                    console.warn('Aviso ao deletar usuário auth:', result.error);

                    // Não dar throw aqui, pois a assistida pode já não existir no Auth

                }

            }



            // Excluir assistida

            const { error: dbErr, count } = await supabase.from('assistidas').delete({ count: 'exact' }).eq('id', a.id);

            if (dbErr) throw dbErr;



            if (count === 0) {

                alert('Não foi possível excluir a assistida. Verifique suas permissões ou se a migration de DELETE policy foi aplicada.');

                return;

            }



            alert('Assistida apagada com sucesso.');

            fetchAssistidas();

        } catch (error: any) {

            alert('Erro ao apagar assistida: ' + error.message);

        }

    };



    const handleSaveAssistida = async () => {

        if (!editingId && checkBlock()) return;

        if (!nome || !cpf || !lat || !lng || !endereco || !medidaInicio || (!editingId && (!email || !senha))) {

            alert('Preencha ao menos o Nome, CPF, Telefone, ' + (!editingId ? 'Email, Senha, ' : '') + 'Endereço, Coordenadas e Início da Medida da Assistida.');

            return;

        }



        setIsSaving(true);

        try {

            // Inherit the city from the user creating/editing

            let finalCityId = profile?.cidade_id;



            if (isMaster()) {

                if (!selectedFormCityId) {

                    alert('Erro: Selecione uma cidade válida.');

                    setIsSaving(false); return;

                }

                finalCityId = selectedFormCityId;

            }



            if (!finalCityId) {

                alert('Erro: Seu usuário não possui uma cidade vinculada.');

                setIsSaving(false); return;

            }



            // Upload files first (optional)

            let publicUrlAssistida = null;

            if (fotoAssistida) {

                const fName = `assistidas/${Date.now()}_${fotoAssistida.name}`;

                const { error: uploadErr } = await supabase.storage.from('fotos').upload(fName, fotoAssistida);

                if (!uploadErr) {

                    const { data } = supabase.storage.from('fotos').getPublicUrl(fName);

                    publicUrlAssistida = data.publicUrl;

                }

            }



            let publicUrlAgressor = null;

            if (agressorFoto) {

                const fName = `agressores/${Date.now()}_${agressorFoto.name}`;

                const { error: uploadErr } = await supabase.storage.from('fotos').upload(fName, agressorFoto);

                if (!uploadErr) {

                    const { data } = supabase.storage.from('fotos').getPublicUrl(fName);

                    publicUrlAgressor = data.publicUrl;

                }

            }



            if (editingId) {

                // UPDATE MODE

                const updatesAss: any = {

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

                if (publicUrlAssistida) updatesAss.foto_url = publicUrlAssistida;



                const { error: assistidaError } = await supabase.from('assistidas').update(updatesAss).eq('id', editingId);

                if (assistidaError) throw assistidaError;



                const hasAgressorData = agressorNome || agressorCpf || agressorDistancia || agressorObs || nivelRisco !== 'baixo';

                if (hasAgressorData) {

                    const { data: extAgressor } = await supabase.from('agressores').select('id').eq('assistida_id', editingId).maybeSingle();

                    const updatesAgr: any = {

                        nome_completo: agressorNome || null,

                        cpf: agressorCpf ? agressorCpf.replace(/\D/g, '') : null,

                        distancia_minima_restricao_metros: parseInt(agressorDistancia) || null,

                        observacoes: agressorObs || null,

                        nivel_risco: nivelRisco,

                        cidade_id: finalCityId,

                    };

                    if (publicUrlAgressor) updatesAgr.foto_url = publicUrlAgressor;



                    if (extAgressor) {

                        await supabase.from('agressores').update(updatesAgr).eq('id', extAgressor.id);

                    } else {

                        await supabase.from('agressores').insert([{

                            ...updatesAgr,

                            assistida_id: editingId,

                            cidade_id: finalCityId,

                            possui_medida_restritiva: true

                        }]);

                    }

                } else {

                    // Ensure risk level is reset to baixo if there's an agressor but all fields were cleared (optional, keeping it simple for now and just updating if fields exist or risk is not low)

                    const { data: extAgressor } = await supabase.from('agressores').select('id').eq('assistida_id', editingId).maybeSingle();

                    if (extAgressor) {

                        await supabase.from('agressores').update({ nivel_risco: 'baixo' }).eq('id', extAgressor.id);

                    }

                }

            } else {

                // INSERT MODE

                const createResult = await adminCreateUser({

                    email,

                    password: senha,

                    nome,

                    role: 'assistida',

                    cidade_id: finalCityId,

                });

                if (!createResult.success) throw new Error(createResult.error || 'Erro ao criar usuário');

                const newUserId = createResult.user!.id;



                const { data: novaAssistida, error: assistidaError } = await supabase.from('assistidas').insert([{

                    cidade_id: finalCityId,

                    usuario_id: newUserId,

                    nome_completo: nome,

                    cpf: cpf.replace(/\D/g, ''),

                    telefone: telefone.replace(/\D/g, ''),

                    endereco,

                    foto_url: publicUrlAssistida,

                    latitude_residencia: parseFloat(lat),

                    longitude_residencia: parseFloat(lng),

                    medida_inicio: medidaInicio,

                    medida_fim: medidaIndeterminada ? null : (medidaFim || null),

                    medida_indeterminada: medidaIndeterminada,

                    ativa: true

                }]).select().single();



                if (assistidaError) throw assistidaError;



                const hasAgressorData = agressorNome || agressorCpf || agressorDistancia || agressorObs || nivelRisco !== 'baixo';

                if (hasAgressorData) {

                    const { error: agressorError } = await supabase.from('agressores').insert([{

                        assistida_id: novaAssistida.id,

                        cidade_id: finalCityId,

                        nome_completo: agressorNome || null,

                        cpf: agressorCpf ? agressorCpf.replace(/\D/g, '') : null,

                        foto_url: publicUrlAgressor,

                        distancia_minima_restricao_metros: parseInt(agressorDistancia) || null,

                        observacoes: agressorObs || null,

                        nivel_risco: nivelRisco,

                        possui_medida_restritiva: true

                    }]);

                    if (agressorError) throw agressorError;

                }

            }



            setShowModal(false);

            setEditingId(null);

            setNome(''); setCpf(''); setTelefone(''); setEndereco(''); setFotoAssistida(null);

            setEmail(''); setSenha('');

            setLat(''); setLng(''); setMedidaInicio(''); setMedidaFim('');

            setMedidaIndeterminada(false); setAgressorNome(''); setAgressorCpf(''); setAgressorFoto(null);

            setAgressorDistancia(''); setAgressorObs(''); setNivelRisco('baixo');



            fetchAssistidas();



        } catch (error: any) {

            console.error(error);

            alert("Erro ao salvar: " + error.message + (error.message.includes('bucket') ? " (Lembre-se de criar o bucket 'fotos' no Supabase Storage)" : ""));

        } finally {

            setIsSaving(false);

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

                (error) => {

                    console.error('Erro ao pegar localização', error);

                    alert('Não foi possível obter a localização. Verifique as permissões do navegador.');

                    setIsLocating(false);

                },

                { enableHighAccuracy: true }

            );

        } else {

            alert('Geolocalização não suportada no seu navegador.');

            setIsLocating(false);

        }

    };



    // The list is fetched dynamically above.



    const isMedidaValida = (a: AssistidaRow) => {

        if (a.medida_indeterminada) return true;

        if (!a.medida_fim) return true;

        return new Date(a.medida_fim) > new Date();

    };



    const filtered = assistidas.filter((a) => {

        const matchesSearch =

            a.nome_completo.toLowerCase().includes(search.toLowerCase()) ||

            a.cpf.includes(search);

        const matchesFilter =

            filterStatus === 'todas' ||

            (filterStatus === 'ativas' && a.ativa) ||

            (filterStatus === 'inativas' && !a.ativa);

        return matchesSearch && matchesFilter;

    });



    const riscoColors: Record<string, string> = {

        baixo: 'badge-success',

        medio: 'badge-warning',

        alto: 'badge-danger',

        critico: 'badge-danger',

    };



    // Open route in external map app or navigate to internal map

    const handleObterRota = (assistida: AssistidaRow) => {

        // Try to get the user's current location for accurate routing

        if (navigator.geolocation) {

            navigator.geolocation.getCurrentPosition(

                (pos) => {

                    const origin = pos.coords.latitude + ',' + pos.coords.longitude;

                    const dest = assistida.latitude + ',' + assistida.longitude;

                    // Open Google Maps directions in a new tab

                    window.open(

                        "https://www.google.com/maps/dir/" + origin + "/" + dest,

                        '_blank'

                    );

                },

                () => {

                    // Fallback: just open destination in Maps

                    window.open(

                        "https://www.google.com/maps/dir/?api=1&destination=" + assistida.latitude + "," + assistida.longitude,

                        '_blank'

                    );

                }

            );

        } else {

            window.open(

                "https://www.google.com/maps/dir/?api=1&destination=" + assistida.latitude + "," + assistida.longitude,

                '_blank'

            );

        }

    };



    // Navigate to internal map focused on assistida

    const handleVerNoMapa = (assistida: AssistidaRow) => {

        navigate("/mapa?lat=" + assistida.latitude + "&lng=" + assistida.longitude + "&id=" + assistida.id);

    };



    const handleOpenDetail = (assistida: AssistidaRow) => {

        setSelectedAssistida(assistida);

        setShowDetailModal(true);

    };



    return (

        <>

            <div className="header">

                <h1 className="header-title">Assistidas</h1>

                <div className="header-actions">

                    <button className="btn btn-primary" onClick={handleNewAssistidaClick}>

                        <Plus size={16} />

                        <span>Nova Assistida</span>

                    </button>

                </div>

            </div>



            <div className="page-content">

                {/* Banner de cidade bloqueada */}

                {isCityBlocked && (

                    <div style={{

                        display: 'flex', alignItems: 'center', gap: '0.75rem',

                        padding: '0.75rem 1rem', marginBottom: '1rem',

                        background: 'var(--danger-50, #fef2f2)', border: '1px solid var(--danger-200, #fecaca)',

                        borderRadius: 'var(--radius-lg)', fontSize: 'var(--font-size-sm)', color: 'var(--danger-700, #b91c1c)',

                    }}>

                        <AlertCircle size={18} style={{ flexShrink: 0 }} />

                        <span>{blockMessage}</span>

                    </div>

                )}



                {/* Filters */}

                <div className="flex items-center gap-3 mb-4" style={{ flexWrap: 'wrap' }}>

                    <div style={{ position: 'relative', flex: '1 1 280px', maxWidth: 400 }}>

                        <Search

                            size={16}

                            style={{

                                position: 'absolute',

                                left: '0.75rem',

                                top: '50%',

                                transform: 'translateY(-50%)',

                                color: 'var(--text-muted)',

                            }}

                        />

                        <input

                            className="form-input"

                            placeholder="Buscar por nome ou CPF..."

                            value={search}

                            onChange={(e) => setSearch(e.target.value)}

                            style={{ paddingLeft: '2.25rem' }}

                        />

                    </div>

                    <div className="flex items-center gap-2">

                        <Filter size={16} style={{ color: 'var(--text-muted)' }} />

                        {(['todas', 'ativas', 'inativas'] as const).map((f) => (

                            <button

                                key={f}

                                className={`btn btn-sm ${filterStatus === f ? 'btn-primary' : 'btn-secondary'}`}

                                onClick={() => setFilterStatus(f)}

                            >

                                {f.charAt(0).toUpperCase() + f.slice(1)}

                            </button>

                        ))}

                    </div>

                </div>



                {/* Table */}

                <ResponsiveDataTable
                    mobileCards={
                        filtered.length === 0 ? (
                            <div className="card">
                                <div className="empty-state">
                                    <div className="empty-state-title">Nenhuma assistida encontrada</div>
                                    <div className="empty-state-text">Tente ajustar os filtros de busca.</div>
                                </div>
                            </div>
                        ) : (
                            <div className="mobile-expandable-list">
                                {filtered.map((a) => {
                                    const valida = isMedidaValida(a);
                                    return (
                                        <MobileExpandableCard
                                            key={a.id}
                                            title={a.nome_completo}
                                            subtitle={a.endereco}
                                            status={
                                                <span className={`badge ${valida && a.ativa ? 'badge-success' : 'badge-neutral'}`}>
                                                    {!a.ativa ? 'Inativa' : valida ? 'Válida' : 'Vencida'}
                                                </span>
                                            }
                                            priority={
                                                <span className={`badge ${riscoColors[a.nivel_risco]}`}>
                                                    {a.nivel_risco === 'critico' ? 'Crítico' :
                                                        a.nivel_risco === 'alto' ? 'Alto' :
                                                            a.nivel_risco === 'medio' ? 'Médio' : 'Baixo'}
                                                </span>
                                            }
                                            primaryInfo={[
                                                { label: 'Telefone', value: a.telefone || '-' },
                                                {
                                                    label: 'Medida',
                                                    value: a.medida_indeterminada
                                                        ? 'Indeterminada'
                                                        : `${new Date(a.medida_inicio).toLocaleDateString('pt-BR')}${a.medida_fim ? ` - ${new Date(a.medida_fim).toLocaleDateString('pt-BR')}` : ''}`,
                                                },
                                            ]}
                                            expandedInfo={[
                                                { label: 'CPF', value: a.cpf },
                                                { label: 'Email', value: a.email || '-' },
                                                { label: 'Endereço', value: a.endereco },
                                                { label: 'Latitude', value: a.latitude || '-' },
                                                { label: 'Longitude', value: a.longitude || '-' },
                                            ]}
                                            actions={[
                                                { label: 'Obter rota', onClick: () => handleObterRota(a), primary: true, icon: <Navigation size={16} /> },
                                                { label: 'Ver no mapa', onClick: () => handleVerNoMapa(a), icon: <MapPin size={16} /> },
                                                { label: 'Editar', onClick: () => handleEditClick(a), icon: <Edit2 size={16} /> },
                                                ...(isMaster() || isCoordenador()
                                                    ? [{ label: 'Excluir', onClick: () => handleDeleteAssistida(a), destructive: true, icon: <Trash2 size={16} /> }]
                                                    : []),
                                            ]}
                                        />
                                    );
                                })}
                            </div>
                        )
                    }
                >
                <div className="table-container">

                    <table className="table">

                        <thead>

                            <tr>

                                <th>Nome</th>

                                <th>Telefone</th>

                                <th>Endereço</th>

                                <th>Medida</th>

                                <th>Risco</th>

                                <th>Status</th>

                                <th style={{ width: 220 }}>Ações</th>

                            </tr>

                        </thead>

                        <tbody>

                            {filtered.map((a) => {

                                const valida = isMedidaValida(a);

                                return (

                                    <tr

                                        key={a.id}

                                        style={{ cursor: 'pointer' }}

                                        onClick={() => handleOpenDetail(a)}

                                    >

                                        <td>

                                            <div style={{ fontWeight: 600 }}>{a.nome_completo}</div>

                                            <div className="text-xs text-muted">{a.cpf}</div>

                                            {a.email && <div className="text-xs text-muted">{a.email}</div>}

                                        </td>

                                        <td>

                                            <div className="flex items-center gap-1">

                                                <Phone size={12} style={{ color: 'var(--text-muted)' }} />

                                                {a.telefone}

                                            </div>

                                        </td>

                                        <td>

                                            <div className="flex items-center gap-1 text-sm">

                                                <MapPin size={12} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />

                                                <span className="truncate" style={{ maxWidth: 200 }}>

                                                    {a.endereco}

                                                </span>

                                            </div>

                                        </td>

                                        <td>

                                            <div className="flex items-center gap-1 text-xs">

                                                <Calendar size={12} style={{ color: 'var(--text-muted)' }} />

                                                {a.medida_indeterminada ? (

                                                    <span>Indeterminada</span>

                                                ) : (

                                                    <span>

                                                        {new Date(a.medida_inicio).toLocaleDateString('pt-BR')}

                                                        {a.medida_fim && ` — ${new Date(a.medida_fim).toLocaleDateString('pt-BR')}`}

                                                    </span>

                                                )}

                                            </div>

                                        </td>

                                        <td>

                                            <span className={`badge ${riscoColors[a.nivel_risco]}`}>

                                                {a.nivel_risco === 'critico' ? '🔴 Crítico' :

                                                    a.nivel_risco === 'alto' ? '🟠 Alto' :

                                                        a.nivel_risco === 'medio' ? '🟡 Médio' : '🟢 Baixo'}

                                            </span>

                                        </td>

                                        <td>

                                            <span className={`badge ${valida && a.ativa ? 'badge-success' : 'badge-neutral'}`}>

                                                {!a.ativa ? 'Inativa' : valida ? 'Válida' : 'Vencida'}

                                            </span>

                                        </td>

                                        <td>

                                            <div className="flex gap-1" onClick={(e) => e.stopPropagation()} style={{ flexWrap: 'wrap' }}>

                                                <button

                                                    className="btn btn-ghost btn-icon btn-sm"

                                                    title="Ver no Mapa"

                                                    onClick={() => handleVerNoMapa(a)}

                                                >

                                                    <MapPin size={14} />

                                                </button>

                                                <button

                                                    className="btn btn-primary btn-sm"

                                                    title="Obter Rota"

                                                    onClick={() => handleObterRota(a)}

                                                    style={{ gap: '0.25rem' }}

                                                >

                                                    <Navigation size={13} />

                                                    Rota

                                                </button>

                                                <button
                                                    className="btn btn-secondary btn-sm"
                                                    title="Editar"
                                                    onClick={() => handleEditClick(a)}
                                                    style={{ gap: '0.25rem' }}
                                                >
                                                    <Edit2 size={13} />
                                                    Editar
                                                </button>

                                                {(isMaster() || isCoordenador()) && (

                                                    <button

                                                        className="btn btn-ghost btn-icon btn-sm"

                                                        title="Excluir"

                                                        onClick={() => handleDeleteAssistida(a)}

                                                    >

                                                        <Trash2 size={14} style={{ color: 'var(--danger-500)' }} />

                                                    </button>

                                                )}

                                            </div>

                                        </td>

                                    </tr>

                                );

                            })}

                            {filtered.length === 0 && (

                                <tr>

                                    <td colSpan={7}>

                                        <div className="empty-state">

                                            <div className="empty-state-title">Nenhuma assistida encontrada</div>

                                            <div className="empty-state-text">Tente ajustar os filtros de busca.</div>

                                        </div>

                                    </td>

                                </tr>

                            )}

                        </tbody>

                    </table>

                </div>
                </ResponsiveDataTable>



                {/* Pagination */}

                <div className="flex items-center justify-between mt-4">

                    <span className="text-sm text-muted">

                        Mostrando {filtered.length} de {assistidas.length} assistidas

                    </span>

                    <div className="flex gap-1">

                        <button className="btn btn-secondary btn-sm" disabled>

                            <ChevronLeft size={14} />

                        </button>

                        <button className="btn btn-primary btn-sm">1</button>

                        <button className="btn btn-secondary btn-sm" disabled>

                            <ChevronRight size={14} />

                        </button>

                    </div>

                </div>

            </div>



            {/* Modal — Detalhe da Assistida */}

            {showDetailModal && selectedAssistida && (

                <div className="modal-overlay" onClick={() => setShowDetailModal(false)}>

                    <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 600 }}>

                        <div className="modal-header">

                            <h2 className="modal-title">Detalhes da Assistida</h2>

                            <button className="btn btn-ghost btn-icon" onClick={() => setShowDetailModal(false)}>

                                <X size={18} />

                            </button>

                        </div>

                        <div className="modal-body">

                            {/* Tabs Navigation */}

                            <div style={{ display: 'flex', borderBottom: '1px solid var(--border-color)', marginBottom: '1.5rem', gap: '1.5rem', overflowX: 'auto' }}>

                                {[

                                    { id: 'info', label: 'Detalhes', icon: <FileText size={16} /> },

                                    { id: 'sos', label: 'S.O.S', icon: <AlertCircle size={16} /> },

                                    { id: 'patrulhas', label: 'Patrulhas', icon: <Car size={16} /> },

                                    { id: 'agressor', label: 'Agressor', icon: <UserX size={16} /> },

                                    { id: 'notas', label: 'Anotações', icon: <Save size={16} /> }

                                ].map(tab => (

                                    <button

                                        key={tab.id}

                                        onClick={() => setDetailTab(tab.id as any)}

                                        style={{

                                            display: 'flex', alignItems: 'center', gap: '0.5rem',

                                            padding: '0.75rem 0',

                                            background: 'none', border: 'none',

                                            color: detailTab === tab.id ? 'var(--primary-600)' : 'var(--text-muted)',

                                            fontWeight: detailTab === tab.id ? 600 : 500,

                                            borderBottom: detailTab === tab.id ? '2px solid var(--primary-600)' : '2px solid transparent',

                                            cursor: 'pointer',

                                            whiteSpace: 'nowrap'

                                        }}

                                    >

                                        {tab.icon} {tab.label}

                                    </button>

                                ))}

                            </div>



                            {/* Tab Content: INFO */}

                            {detailTab === 'info' && (

                                <>

                                    <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '1.5rem' }}>

                                        <div style={{

                                            width: 56, height: 56, borderRadius: 'var(--radius-full)',

                                            background: 'var(--primary-100)', color: 'var(--primary-600)',

                                            display: 'flex', alignItems: 'center', justifyContent: 'center',

                                            fontWeight: 800, fontSize: 'var(--font-size-xl)', flexShrink: 0,

                                        }}>

                                            {selectedAssistida.nome_completo.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()}

                                        </div>

                                        <div style={{ flex: 1, minWidth: 0 }}>

                                            <div style={{ fontWeight: 700, fontSize: 'var(--font-size-lg)' }}>

                                                {selectedAssistida.nome_completo}

                                            </div>

                                            <div className="text-sm text-muted">{selectedAssistida.cpf}</div>

                                        </div>

                                        <span className={`badge ${riscoColors[selectedAssistida.nivel_risco]}`}>

                                            Risco: {selectedAssistida.nivel_risco}

                                        </span>

                                    </div>



                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', marginBottom: '1.5rem' }}>

                                        <div style={{ padding: '0.75rem', background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)' }}>

                                            <div className="text-xs text-muted" style={{ marginBottom: '0.25rem' }}>

                                                <Phone size={11} style={{ display: 'inline', marginRight: 4 }} /> Telefone

                                            </div>

                                            <div className="text-sm font-semibold">{selectedAssistida.telefone}</div>

                                        </div>

                                        <div style={{ padding: '0.75rem', background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)' }}>

                                            <div className="text-xs text-muted" style={{ marginBottom: '0.25rem' }}>

                                                <Shield size={11} style={{ display: 'inline', marginRight: 4 }} /> Medida Protetiva

                                            </div>

                                            <div className="text-sm font-semibold">

                                                {isMedidaValida(selectedAssistida)

                                                    ? <span style={{ color: 'var(--success-700)' }}>✓ Válida</span>

                                                    : <span style={{ color: 'var(--danger-600)' }}>✗ Vencida</span>}

                                            </div>

                                        </div>

                                        <div style={{ padding: '0.75rem', background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)' }}>

                                            <div className="text-xs text-muted" style={{ marginBottom: '0.25rem' }}>

                                                <Calendar size={11} style={{ display: 'inline', marginRight: 4 }} /> Período

                                            </div>

                                            <div className="text-sm font-semibold">

                                                {selectedAssistida.medida_indeterminada

                                                    ? 'Indeterminada'

                                                    : `${new Date(selectedAssistida.medida_inicio).toLocaleDateString('pt-BR')}${selectedAssistida.medida_fim ? ` a ${new Date(selectedAssistida.medida_fim).toLocaleDateString('pt-BR')}` : ''}`}

                                            </div>

                                        </div>

                                        <div style={{ padding: '0.75rem', background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)' }}>

                                            <div className="text-xs text-muted" style={{ marginBottom: '0.25rem' }}>

                                                <Clock size={11} style={{ display: 'inline', marginRight: 4 }} /> Última Visita

                                            </div>

                                            <div className="text-sm font-semibold">

                                                {selectedAssistida.ultima_visita

                                                    ? new Date(selectedAssistida.ultima_visita).toLocaleDateString('pt-BR')

                                                    : 'Nenhuma'}

                                            </div>

                                        </div>

                                    </div>



                                    <div style={{ padding: '0.75rem 1rem', background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)', marginBottom: '1.5rem' }}>

                                        <div className="text-xs text-muted" style={{ marginBottom: '0.25rem' }}>

                                            <MapPin size={11} style={{ display: 'inline', marginRight: 4 }} /> Endereço

                                        </div>

                                        <div className="text-sm font-semibold">{selectedAssistida.endereco}</div>

                                        <div className="text-xs text-muted" style={{ marginTop: '0.25rem' }}>

                                            📍 {selectedAssistida.latitude.toFixed(6)}, {selectedAssistida.longitude.toFixed(6)}

                                        </div>

                                    </div>



                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>

                                        <button className="btn btn-primary btn-lg" onClick={() => { setShowDetailModal(false); handleObterRota(selectedAssistida); }} style={{ justifyContent: 'center' }}>

                                            <Navigation size={18} /> Obter Rota

                                        </button>

                                        <button className="btn btn-secondary btn-lg" onClick={() => { setShowDetailModal(false); handleVerNoMapa(selectedAssistida); }} style={{ justifyContent: 'center' }}>

                                            <MapPin size={18} /> Ver no Mapa

                                        </button>

                                        <button className="btn btn-secondary" onClick={() => window.open(`https://www.google.com/maps/@${selectedAssistida.latitude},${selectedAssistida.longitude},18z`, '_blank')} style={{ justifyContent: 'center' }}>

                                            <ExternalLink size={16} /> Abrir no Google Maps

                                        </button>

                                        <button className="btn btn-secondary" onClick={() => window.open(`https://www.waze.com/ul?ll=${selectedAssistida.latitude},${selectedAssistida.longitude}&navigate=yes`, '_blank')} style={{ justifyContent: 'center' }}>

                                            <Route size={16} /> Abrir no Waze

                                        </button>

                                    </div>

                                </>

                            )}



                            {/* Tab Content: SOS */}

                            {detailTab === 'sos' && (

                                <div style={{ maxHeight: 400, overflowY: 'auto' }}>

                                    {detalhesSos.length === 0 ? (

                                        <p style={{ color: 'var(--text-muted)' }}>Nenhum alerta de S.O.S registrado para esta assistida.</p>

                                    ) : (

                                        detalhesSos.map(sos => (

                                            <div key={sos.id} style={{ padding: '1rem', background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)', marginBottom: '0.5rem' }}>

                                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>

                                                    <span style={{ fontWeight: 600 }}>Alerta Gerado</span>

                                                    <span style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>{new Date(sos.created_at).toLocaleString('pt-BR')}</span>

                                                </div>

                                                <span className={`badge ${sos.status === 'ativo' ? 'badge-danger' : sos.status === 'atendido' ? 'badge-success' : 'badge-neutral'}`}>

                                                    {sos.status.toUpperCase()}

                                                </span>

                                            </div>

                                        ))

                                    )}

                                </div>

                            )}



                            {/* Tab Content: PATRULHAS */}

                            {detailTab === 'patrulhas' && (

                                <div style={{ maxHeight: 400, overflowY: 'auto' }}>

                                    {detalhesRondas.length === 0 ? (

                                        <p style={{ color: 'var(--text-muted)' }}>Nenhuma visita/ronda registrada para esta assistida.</p>

                                    ) : (

                                        detalhesRondas.map(ronda => (

                                            <div key={ronda.id} style={{ padding: '1rem', background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)', marginBottom: '0.5rem' }}>

                                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>

                                                    <span style={{ fontWeight: 600 }}>Ronda Realizada</span>

                                                    <span style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>{new Date(ronda.created_at).toLocaleString('pt-BR')}</span>

                                                </div>

                                                <div className="text-sm">Finalizada em: {ronda.finalizado_em ? new Date(ronda.finalizado_em).toLocaleString('pt-BR') : 'Em andamento'}</div>

                                            </div>

                                        ))

                                    )}

                                </div>

                            )}



                            {/* Tab Content: AGRESSOR */}

                            {detailTab === 'agressor' && (

                                <div>

                                    {!detalhesAgressor ? (

                                        <p style={{ color: 'var(--text-muted)' }}>Nenhum agressor vinculado a esta assistida.</p>

                                    ) : (

                                        <div style={{ background: 'var(--bg-tertiary)', padding: '1rem', borderRadius: 'var(--radius-md)' }}>

                                            <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '1rem' }}>

                                                {detalhesAgressor.foto_url ? (

                                                    <img src={detalhesAgressor.foto_url} alt="Agressor" style={{ width: 64, height: 64, borderRadius: 'var(--radius-md)', objectFit: 'cover' }} />

                                                ) : (

                                                    <div style={{ width: 64, height: 64, background: 'var(--surface-color)', borderRadius: 'var(--radius-md)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>

                                                        <UserX size={24} style={{ color: 'var(--text-muted)' }} />

                                                    </div>

                                                )}

                                                <div>

                                                    <h3 style={{ margin: 0, fontSize: '1.1rem' }}>{detalhesAgressor.nome_completo}</h3>

                                                    <span className="text-muted text-sm">{detalhesAgressor.cpf}</span>

                                                </div>

                                            </div>

                                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>

                                                <div>

                                                    <div className="text-xs text-muted">Nível de Risco</div>

                                                    <span className={`badge ${riscoColors[detalhesAgressor.nivel_risco]}`}>{detalhesAgressor.nivel_risco.toUpperCase()}</span>

                                                </div>

                                                <div>

                                                    <div className="text-xs text-muted">Restrição de Distância</div>

                                                    <div className="font-semibold">{detalhesAgressor.distancia_minima_restricao_metros} metros</div>

                                                </div>

                                            </div>

                                            {detalhesAgressor.observacoes && (

                                                <div style={{ marginTop: '1rem' }}>

                                                    <div className="text-xs text-muted">Observações</div>

                                                    <p className="text-sm" style={{ margin: '0.25rem 0 0 0' }}>{detalhesAgressor.observacoes}</p>

                                                </div>

                                            )}

                                        </div>

                                    )}

                                </div>

                            )}



                            {/* Tab Content: NOTAS */}

                            {detailTab === 'notas' && (

                                <div>

                                    <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginBottom: '1rem' }}>

                                        Adicione detalhes, histórico ou informações importantes sobre a assistida.

                                    </p>

                                    <textarea

                                        className="form-input"

                                        style={{ minHeight: '150px', resize: 'vertical' }}

                                        placeholder="Digite as anotações..."

                                        value={obsAssistida}

                                        onChange={(e) => setObsAssistida(e.target.value)}

                                    />

                                    <button

                                        className="btn btn-primary"

                                        style={{ marginTop: '1rem', width: '100%', justifyContent: 'center' }}

                                        disabled={isSavingObs}

                                        onClick={handleSaveObservacoes}

                                    >

                                        <Save size={18} />

                                        {isSavingObs ? 'Salvando...' : 'Salvar Anotações'}

                                    </button>

                                </div>

                            )}

                        </div>

                    </div>

                </div>

            )}



            {/* Modal — Nova Assistida */}

            {showModal && (

                <div className="modal-overlay" onClick={() => setShowModal(false)}>

                    <div className="modal" onClick={(e) => e.stopPropagation()}>

                        <div className="modal-header">

                            <h2 className="modal-title">{editingId ? 'Editar Assistida' : 'Nova Assistida'}</h2>

                            <button className="btn btn-ghost btn-icon" onClick={() => setShowModal(false)}>

                                ✕

                            </button>

                        </div>

                        <div className="modal-body">

                            {isMaster() && (

                                <div className="form-group">

                                    <label className="form-label">Cidade</label>

                                    <select

                                        className="form-input"

                                        value={selectedFormCityId}

                                        onChange={e => setSelectedFormCityId(e.target.value)}

                                    >

                                        <option value="" disabled>Selecione a cidade da assistida</option>

                                        {cidades.map(c => (

                                            <option key={c.id} value={c.id}>{c.nome} - {c.estado}</option>

                                        ))}

                                    </select>

                                </div>

                            )}

                            <div className="form-group">

                                <label className="form-label">Nome Completo</label>

                                <input className="form-input" placeholder="Nome completo da assistida" value={nome} onChange={e => setNome(e.target.value)} />

                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>

                                <div className="form-group">

                                    <label className="form-label">CPF</label>

                                    <input

                                        className="form-input"

                                        placeholder="000.000.000-00"

                                        maxLength={14}

                                        value={cpf}

                                        onChange={(e) => setCpf(maskCPF(e.target.value))}

                                    />

                                </div>

                                <div className="form-group">

                                    <label className="form-label">Telefone</label>

                                    <input

                                        className="form-input"

                                        placeholder="(00) 00000-0000"

                                        maxLength={15}

                                        value={telefone}

                                        onChange={(e) => setTelefone(maskPhone(e.target.value))}

                                    />

                                </div>

                            </div>

                            <div className="form-group">

                                <label className="form-label">Endereço</label>

                                <input className="form-input" placeholder="Endereço completo" value={endereco} onChange={e => setEndereco(e.target.value)} />

                            </div>

                            {!editingId && (

                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>

                                    <div className="form-group">

                                        <label className="form-label">Email de Acesso</label>

                                        <input className="form-input" type="email" placeholder="email@exemplo.com" value={email} onChange={e => setEmail(e.target.value)} />

                                    </div>

                                    <div className="form-group">

                                        <label className="form-label">Senha de Acesso</label>

                                        <input className="form-input" type="password" placeholder="Senha segura para login" value={senha} onChange={e => setSenha(e.target.value)} />

                                    </div>

                                </div>

                            )}

                            <div className="form-group">

                                <label className="form-label">Upload de Foto de Perfil (Opcional)</label>

                                <input className="form-input" type="file" accept="image/*" onChange={e => setFotoAssistida(e.target.files?.[0] || null)} />

                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>

                                <div className="form-group">

                                    <label className="form-label">Latitude</label>

                                    <input className="form-input" type="number" step="0.000001" placeholder="-9.665800" value={lat} onChange={e => setLat(e.target.value)} />

                                </div>

                                <div className="form-group">

                                    <label className="form-label">Longitude</label>

                                    <input className="form-input" type="number" step="0.000001" placeholder="-35.735000" value={lng} onChange={e => setLng(e.target.value)} />

                                </div>

                            </div>

                            <button

                                type="button"

                                className="btn btn-secondary w-full"

                                style={{ marginBottom: '1.25rem', display: 'flex', justifyContent: 'center' }}

                                onClick={handleGetLocation}

                                disabled={isLocating}

                            >

                                <MapPin size={16} />

                                {isLocating ? 'Buscando GPS...' : 'Capturar Coordenadas Atuais'}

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

                                <label className="flex items-center gap-2" style={{ cursor: 'pointer' }}>

                                    <input type="checkbox" checked={medidaIndeterminada} onChange={e => {

                                        setMedidaIndeterminada(e.target.checked);

                                        if (e.target.checked) setMedidaFim('');

                                    }} />

                                    <span className="text-sm">Medida por prazo indeterminado</span>

                                </label>

                            </div>

                            <div className="form-group">

                                <label className="form-label">Nível de Risco</label>

                                <select className="form-input form-select" value={nivelRisco} onChange={e => setNivelRisco(e.target.value)}>

                                    <option value="baixo">Baixo</option>

                                    <option value="medio">Médio</option>

                                    <option value="alto">Alto</option>

                                    <option value="critico">Crítico</option>

                                </select>

                            </div>



                            {/* AGRESSOR SECTION */}

                            <hr style={{ margin: '1.5rem 0', borderColor: 'var(--border-color)' }} />

                            <h3 style={{ fontSize: '1rem', fontWeight: 600, marginBottom: '1rem', color: 'var(--danger-500)', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>

                                <Shield size={18} />

                                Dados do Agressor (Opcional)

                            </h3>



                            <div className="form-group">

                                <label className="form-label">Nome Completo (Agressor)</label>

                                <input className="form-input" placeholder="Nome do agressor" value={agressorNome} onChange={e => setAgressorNome(e.target.value)} />

                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>

                                <div className="form-group">

                                    <label className="form-label">CPF (Agressor)</label>

                                    <input

                                        className="form-input"

                                        placeholder="000.000.000-00"

                                        maxLength={14}

                                        value={agressorCpf}

                                        onChange={(e) => setAgressorCpf(maskCPF(e.target.value))}

                                    />

                                </div>

                                <div className="form-group">

                                    <label className="form-label">Distância Restritiva (Metros)</label>

                                    <input className="form-input" type="number" placeholder="ex: 500" value={agressorDistancia} onChange={e => setAgressorDistancia(e.target.value)} />

                                </div>

                            </div>

                            <div className="form-group">

                                <label className="form-label">Upload de Foto do Agressor (Opcional)</label>

                                <input className="form-input" type="file" accept="image/*" onChange={e => setAgressorFoto(e.target.files?.[0] || null)} />

                                <p className="text-xs text-muted mt-1">Ajuda a patrulha no reconhecimento rápido.</p>

                            </div>

                            <div className="form-group">

                                <label className="form-label">Observações (Agressor)</label>

                                <textarea className="form-input" placeholder="Características, histórico, etc." rows={2} value={agressorObs} onChange={e => setAgressorObs(e.target.value)} />

                            </div>

                        </div>

                        <div className="modal-footer">

                            <button className="btn btn-secondary" onClick={() => setShowModal(false)} disabled={isSaving}>

                                Cancelar

                            </button>

                            <button className="btn btn-primary" onClick={handleSaveAssistida} disabled={isSaving}>

                                {isSaving ? 'Salvando...' : 'Salvar Assistida'}

                            </button>

                        </div>

                    </div >

                </div >

            )

            }

        </>

    );

}



