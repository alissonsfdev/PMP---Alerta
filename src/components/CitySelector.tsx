import { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import useAuthStore from '../store/authStore';

export default function CitySelector() {
    const [cidades, setCidades] = useState<{ id: string; nome: string }[]>([]);
    const { selectedCityId, setSelectedCityId, isMaster } = useAuthStore();

    useEffect(() => {
        if (isMaster()) {
            fetchCidades();
        }
    }, [isMaster]);

    const fetchCidades = async () => {
        const { data } = await supabase.from('cidades').select('id, nome').order('nome');
        if (data) {
            setCidades(data);
        }
    };

    // Só exibe se for master
    if (!isMaster()) return null;

    return (
        <div style={{ borderBottom: '1px solid var(--border-color)', backgroundColor: 'var(--bg-tertiary)' }}>
            <select
                className="form-select"
                value={selectedCityId || ''}
                onChange={(e) => setSelectedCityId(e.target.value === '' ? null : e.target.value)}
                style={{
                    width: '100%',
                    fontSize: '0.875rem',
                    padding: '0.75rem 1.25rem',
                    border: 'none',
                    backgroundColor: 'transparent',
                    color: 'var(--text-primary)',
                    fontWeight: 600,
                    cursor: 'pointer',
                    outline: 'none',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden'
                }}
            >
                <option value="">🌍 Todas as Cidades</option>
                {cidades.map(c => (
                    <option key={c.id} value={c.id}>📍 {c.nome}</option>
                ))}
            </select>
        </div>
    );
}
