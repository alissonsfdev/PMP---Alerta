import { useState, useEffect } from 'react';
import { Camera, Save, MapPin, User, Phone, FileText, Loader } from 'lucide-react';
import { supabase } from '../lib/supabase';
import useAuthStore from '../store/authStore';

export default function AssistidaProfilePage() {
    const { profile } = useAuthStore();
    const [isLoading, setIsLoading] = useState(true);
    const [isSaving, setIsSaving] = useState(false);
    const [assistidaId, setAssistidaId] = useState<string | null>(null);

    // Form states
    const [nome, setNome] = useState('');
    const [telefone, setTelefone] = useState('');
    const [fotoFile, setFotoFile] = useState<File | null>(null);
    const [fotoPreview, setFotoPreview] = useState<string | null>(null);

    // Fixed states (only for viewing)
    const [cpf, setCpf] = useState('');
    const [endereco, setEndereco] = useState('');

    useEffect(() => {
        const fetchProfile = async () => {
            if (!profile?.id) return;
            setIsLoading(true);

            try {
                const { data, error } = await supabase
                    .from('assistidas')
                    .select('id, nome_completo, telefone, foto_url, cpf, endereco')
                    .eq('usuario_id', profile.id)
                    .single();

                if (error) throw error;

                if (data) {
                    setAssistidaId(data.id);
                    setNome(data.nome_completo || '');
                    setTelefone(data.telefone || '');
                    setFotoPreview(data.foto_url || null);
                    setCpf(data.cpf || '');
                    setEndereco(data.endereco || '');
                }
            } catch (err) {
                console.error("Erro ao carregar perfil:", err);
            } finally {
                setIsLoading(false);
            }
        };

        fetchProfile();
    }, [profile?.id]);

    const handlePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files[0]) {
            const file = e.target.files[0];
            setFotoFile(file);
            const reader = new FileReader();
            reader.onloadend = () => {
                setFotoPreview(reader.result as string);
            };
            reader.readAsDataURL(file);
        }
    };

    const handleSave = async () => {
        if (!assistidaId) return;
        setIsSaving(true);

        try {
            let publicUrl = fotoPreview;

            // Se o usuário selecionou uma nova foto (arquivo)
            if (fotoFile) {
                const fName = `${Date.now()}_assistida_${fotoFile.name}`;
                const { error: uploadErr } = await supabase.storage.from('fotos').upload(fName, fotoFile);
                if (uploadErr) {
                    throw uploadErr;
                }
                const { data } = supabase.storage.from('fotos').getPublicUrl(fName);
                publicUrl = data.publicUrl;
            }

            const updates = {
                nome_completo: nome,
                telefone: telefone.replace(/\D/g, ''),
                foto_url: publicUrl,
            };

            const { error } = await supabase.from('assistidas').update(updates).eq('id', assistidaId);

            if (error) throw error;

            // Atualiza também o nome na tabela usuarios se existir
            if (profile?.id) {
                await supabase.from('usuarios').update({ nome }).eq('id', profile.id);
            }

            alert('Perfil atualizado com sucesso!');
        } catch (err: any) {
            console.error(err);
            alert('Erro ao atualizar perfil: ' + (err.message || 'Erro desconhecido.'));
        } finally {
            setIsSaving(false);
        }
    };

    if (isLoading) {
        return (
            <div className="flex items-center justify-center p-8">
                <Loader className="animate-spin text-primary" size={32} />
                <span className="ml-3 text-muted">Carregando seu perfil...</span>
            </div>
        );
    }

    return (
        <div className="fade-in pb-8">
            <div style={{
                padding: '1.5rem',
                background: 'var(--bg-secondary)',
                borderBottom: '1px solid var(--border-color)',
                display: 'flex',
                gap: '1rem',
                alignItems: 'flex-start'
            }}>


                <h1 style={{
                    fontSize: '1.2rem',
                    fontWeight: 800,
                    lineHeight: 1.2,
                    margin: 0,
                    color: 'var(--text-primary)',
                    flexShrink: 0
                }}>
                    Meu<br />Perfil
                </h1>

                <p style={{
                    margin: 0,
                    fontSize: '0.85rem',
                    color: 'var(--text-muted)',
                    lineHeight: 1.4,
                    flex: 1
                }}>
                    Atualize sua foto e dados de contato. Algumas informações de segurança não podem ser alteradas.
                </p>
            </div>

            <div className="page-content" style={{ maxWidth: 800, margin: '2rem auto 0' }}>
                <div className="card">
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>

                        {/* Seção da Foto */}
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1rem' }}>
                            <div style={{ position: 'relative' }}>
                                <div style={{
                                    width: 120, height: 120, borderRadius: '50%', backgroundColor: 'var(--bg-tertiary)',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
                                    border: '4px solid var(--bg-card)', boxShadow: 'var(--shadow-md)'
                                }}>
                                    {fotoPreview ? (
                                        <img src={fotoPreview} alt="Sua Foto" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                    ) : (
                                        <User size={48} color="var(--text-muted)" />
                                    )}
                                </div>
                                <label style={{
                                    position: 'absolute', bottom: 0, right: 0, background: 'var(--primary-500)', color: 'white',
                                    width: 36, height: 36, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    cursor: 'pointer', boxShadow: 'var(--shadow-sm)', transition: 'background var(--transition-base)'
                                }} className="hover:bg-primary-600">
                                    <Camera size={18} />
                                    <input type="file" accept="image/*" style={{ display: 'none' }} onChange={handlePhotoChange} />
                                </label>
                            </div>
                            <div className="text-sm text-center text-muted">
                                Toque no ícone da câmera para alterar sua foto.
                            </div>
                        </div>

                        <hr style={{ borderColor: 'var(--border-color)', margin: '0' }} />

                        {/* Campos Editáveis */}
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '1.5rem' }}>
                            <h3 style={{ fontSize: '1.1rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                <User size={18} className="text-primary" /> Dados Pessoais
                            </h3>

                            <div className="form-group mb-0">
                                <label className="form-label">Nome Completo</label>
                                <input
                                    type="text"
                                    className="form-input"
                                    placeholder="Seu nome completo"
                                    value={nome}
                                    onChange={(e) => setNome(e.target.value)}
                                />
                            </div>

                            <div className="form-group mb-0">
                                <label className="form-label">Telefone / WhatsApp</label>
                                <div style={{ position: 'relative' }}>
                                    <Phone size={18} style={{ position: 'absolute', left: '1rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                                    <input
                                        type="tel"
                                        className="form-input"
                                        placeholder="(00) 00000-0000"
                                        style={{ paddingLeft: '2.5rem' }}
                                        value={telefone}
                                        onChange={(e) => setTelefone(e.target.value)}
                                    />
                                </div>
                            </div>
                        </div>

                        <hr style={{ borderColor: 'var(--border-color)', margin: '0' }} />

                        {/* Campos Não Editáveis (Segurança) */}
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '1.5rem', opacity: 0.8 }}>
                            <h3 style={{ fontSize: '1.1rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--text-muted)' }}>
                                <FileText size={18} /> Informações Fixas (Segurança)
                            </h3>
                            <p className="text-sm text-muted mb-2">
                                Por motivos de segurança e cumprimento de medidas restritivas, estes dados não podem ser alterados por aqui. Caso mude de endereço, acione sua coordenação presencialmente.
                            </p>

                            <div className="form-group mb-0">
                                <label className="form-label text-muted">CPF</label>
                                <input
                                    type="text"
                                    className="form-input"
                                    value={cpf}
                                    disabled
                                    style={{ background: 'var(--bg-tertiary)', cursor: 'not-allowed' }}
                                />
                            </div>

                            <div className="form-group mb-0">
                                <label className="form-label text-muted">Endereço Residencial Cadastrado</label>
                                <div style={{ position: 'relative' }}>
                                    <MapPin size={18} style={{ position: 'absolute', left: '1rem', top: '1rem', color: 'var(--text-muted)' }} />
                                    <textarea
                                        className="form-input"
                                        value={endereco}
                                        disabled
                                        style={{ background: 'var(--bg-tertiary)', cursor: 'not-allowed', paddingLeft: '2.5rem', minHeight: '80px', resize: 'none' }}
                                    />
                                </div>
                            </div>
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1rem' }}>
                            <button
                                className="btn btn-primary"
                                onClick={handleSave}
                                disabled={isSaving || !nome}
                                style={{ minWidth: '150px', justifyContent: 'center' }}
                            >
                                {isSaving ? (
                                    <><Loader size={18} className="animate-spin" /> Salvando...</>
                                ) : (
                                    <><Save size={18} /> Salvar Perfil</>
                                )}
                            </button>
                        </div>

                    </div>
                </div>
            </div>
        </div>
    );
}
