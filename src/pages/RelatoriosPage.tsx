import { useState, useEffect, useCallback } from 'react';
import { FileText, Download, FileSpreadsheet, FileDown, CheckCircle, Database, AlertCircle } from 'lucide-react';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import useAuthStore from '../store/authStore';
import { generateReport, reportConfigs, type ReportType, type ReportFilters } from '../services/reportService';
import { supabase } from '../lib/supabase';

const reportTypeOptions: { value: ReportType; label: string; description: string }[] = [
  { value: 'assistidas', label: 'Assistidas', description: 'Cadastro completo de mulheres assistidas' },
  { value: 'sos', label: 'Alertas SOS', description: 'Histórico de alertas de emergência e tempos de resposta' },
  { value: 'checkins', label: 'Check-ins', description: 'Registros de visitas e check-ins realizados' },
  { value: 'rondas', label: 'Rondas', description: 'Patrulhas realizadas, durações e cobertura' },
  { value: 'notificacoes', label: 'Notificações', description: 'Histórico de notificações enviadas' },
  { value: 'agressores', label: 'Agressores', description: 'Cadastro de agressores e níveis de risco' },
  { value: 'auditoria', label: 'Auditoria', description: 'Log completo de ações no sistema' },
];

export default function RelatoriosPage() {
  const { profile, selectedCityId, isMaster } = useAuthStore();
  const [selectedType, setSelectedType] = useState<ReportType>('assistidas');
  const [formato, setFormato] = useState<'pdf' | 'csv'>('pdf');
  const [dataInicio, setDataInicio] = useState('');
  const [dataFim, setDataFim] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [lastResult, setLastResult] = useState<{ fileName: string; rows: number } | null>(null);
  const [previewData, setPreviewData] = useState<any[]>([]);
  const [previewCount, setPreviewCount] = useState<number>(0);
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const [recordCounts, setRecordCounts] = useState<Record<string, number>>({});

  const targetCityId = isMaster() ? (selectedCityId || profile?.cidade_id) : profile?.cidade_id;

  // Tabela Supabase correspondente a cada tipo
  const tableMap: Record<ReportType, string> = {
    assistidas: 'assistidas',
    sos: 'alertas_sos',
    checkins: 'checkins_ronda',
    rondas: 'rotas_ronda',
    notificacoes: 'notificacoes_personalizadas',
    agressores: 'agressores',
    auditoria: 'audit_logs',
  };

  // Buscar contagens de registros ao montar
  useEffect(() => {
    async function fetchCounts() {
      const counts: Record<string, number> = {};
      const types: ReportType[] = ['assistidas', 'sos', 'checkins', 'rondas', 'notificacoes', 'agressores'];
      await Promise.allSettled(types.map(async (t) => {
        try {
          let q = supabase.from(tableMap[t]).select('id', { count: 'exact', head: true });
          if (targetCityId) q = q.eq('cidade_id', targetCityId);
          const { count } = await q;
          counts[t] = count || 0;
        } catch { counts[t] = 0; }
      }));
      setRecordCounts(counts);
    }
    fetchCounts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetCityId]);

  // Buscar preview quando o tipo muda
  const fetchPreview = useCallback(async () => {
    setIsLoadingPreview(true);
    setPreviewData([]);
    setPreviewCount(0);
    try {
      const table = tableMap[selectedType];
      if (!table) return;

      let countQuery = supabase.from(table).select('id', { count: 'exact', head: true });
      if (targetCityId) countQuery = countQuery.eq('cidade_id', targetCityId);
      if (dataInicio) countQuery = countQuery.gte('created_at', dataInicio);
      if (dataFim) countQuery = countQuery.lte('created_at', dataFim + 'T23:59:59');
      const { count } = await countQuery;
      setPreviewCount(count || 0);

      // Buscar até 5 registros para preview
      let dataQuery = supabase.from(table).select('*').order('created_at', { ascending: false }).limit(5);
      if (targetCityId) dataQuery = dataQuery.eq('cidade_id', targetCityId);
      if (dataInicio) dataQuery = dataQuery.gte('created_at', dataInicio);
      if (dataFim) dataQuery = dataQuery.lte('created_at', dataFim + 'T23:59:59');
      const { data } = await dataQuery;
      setPreviewData(data || []);
    } catch {
      setPreviewData([]);
    } finally {
      setIsLoadingPreview(false);
    }
  }, [selectedType, targetCityId, dataInicio, dataFim]);

  useEffect(() => {
    fetchPreview();
  }, [fetchPreview]);

  const handleGenerate = async () => {
    setIsGenerating(true);
    setLastResult(null);
    try {
      const filters: ReportFilters = {
        type: selectedType,
        cidadeId: targetCityId,
        dataInicio: dataInicio || undefined,
        dataFim: dataFim || undefined,
        formato,
      };
      const result = await generateReport(filters, profile?.id, targetCityId || undefined);
      setLastResult(result);
    } catch (err: any) {
      alert('Erro ao gerar relatório: ' + (err.message || JSON.stringify(err)));
    } finally {
      setIsGenerating(false);
    }
  };

  const selectedConfig = reportConfigs[selectedType];

  return (
    <>
      <div className="header">
        <h1 className="header-title">Relatórios</h1>
      </div>
      <div className="page-content">
        <div className="page-header">
          <h2 className="page-title">Gerador de Relatórios</h2>
          <p className="page-description">Exporte relatórios em PDF ou CSV com filtros personalizados.</p>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: '1.5rem' }}>
          {/* Seleção de Tipo */}
          <div className="card">
            <div className="card-header">
              <h3 className="card-title"><FileText size={16} /> Tipo de Relatório</h3>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              {reportTypeOptions.map(opt => (
                <div
                  key={opt.value}
                  onClick={() => { setSelectedType(opt.value); setLastResult(null); }}
                  style={{
                    padding: '0.75rem 1rem',
                    borderRadius: 'var(--radius-md)',
                    cursor: 'pointer',
                    border: selectedType === opt.value ? '2px solid var(--primary-500)' : '1px solid var(--border-color)',
                    background: selectedType === opt.value ? 'var(--primary-50)' : 'transparent',
                    transition: 'all var(--transition-fast)',
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 'var(--font-size-sm)', color: selectedType === opt.value ? 'var(--primary-600)' : 'var(--text-primary)' }}>
                      {opt.label}
                    </div>
                    <div className="text-xs text-muted" style={{ marginTop: '0.15rem' }}>{opt.description}</div>
                  </div>
                  {recordCounts[opt.value] !== undefined && (
                    <span className="badge badge-info" style={{ fontSize: '0.65rem', flexShrink: 0, marginLeft: '0.5rem' }}>
                      {recordCounts[opt.value]}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Configuração */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div className="card">
              <div className="card-header">
                <h3 className="card-title">Configurações</h3>
              </div>

              {/* Período */}
              <div style={{ marginBottom: '1rem' }}>
                <label className="form-label" style={{ fontSize: 'var(--font-size-xs)', marginBottom: '0.25rem', display: 'block' }}>Período</label>
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <input
                    type="date"
                    className="form-input"
                    value={dataInicio}
                    onChange={e => setDataInicio(e.target.value)}
                    style={{ flex: 1 }}
                  />
                  <span className="text-xs text-muted">até</span>
                  <input
                    type="date"
                    className="form-input"
                    value={dataFim}
                    onChange={e => setDataFim(e.target.value)}
                    style={{ flex: 1 }}
                  />
                </div>
                <div className="text-xs text-muted" style={{ marginTop: '0.25rem' }}>
                  Deixe vazio para incluir todos os registros.
                </div>
              </div>

              {/* Formato */}
              <div style={{ marginBottom: '1rem' }}>
                <label className="form-label" style={{ fontSize: 'var(--font-size-xs)', marginBottom: '0.5rem', display: 'block' }}>Formato</label>
                <div style={{ display: 'flex', gap: '0.75rem' }}>
                  <div
                    onClick={() => setFormato('pdf')}
                    style={{
                      flex: 1, padding: '1rem', borderRadius: 'var(--radius-md)', cursor: 'pointer',
                      border: formato === 'pdf' ? '2px solid var(--primary-500)' : '1px solid var(--border-color)',
                      background: formato === 'pdf' ? 'var(--primary-50)' : 'transparent',
                      display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.5rem',
                    }}
                  >
                    <FileDown size={24} style={{ color: formato === 'pdf' ? 'var(--primary-500)' : 'var(--text-muted)' }} />
                    <span style={{ fontWeight: 600, fontSize: 'var(--font-size-sm)', color: formato === 'pdf' ? 'var(--primary-600)' : 'var(--text-primary)' }}>PDF</span>
                    <span className="text-xs text-muted">Documento formatado</span>
                  </div>
                  <div
                    onClick={() => setFormato('csv')}
                    style={{
                      flex: 1, padding: '1rem', borderRadius: 'var(--radius-md)', cursor: 'pointer',
                      border: formato === 'csv' ? '2px solid var(--primary-500)' : '1px solid var(--border-color)',
                      background: formato === 'csv' ? 'var(--primary-50)' : 'transparent',
                      display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.5rem',
                    }}
                  >
                    <FileSpreadsheet size={24} style={{ color: formato === 'csv' ? 'var(--primary-500)' : 'var(--text-muted)' }} />
                    <span style={{ fontWeight: 600, fontSize: 'var(--font-size-sm)', color: formato === 'csv' ? 'var(--primary-600)' : 'var(--text-primary)' }}>CSV</span>
                    <span className="text-xs text-muted">Planilha Excel</span>
                  </div>
                </div>
              </div>

              {/* Info do relatório */}
              <div style={{
                padding: '0.75rem', background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)',
                marginBottom: '1rem',
              }}>
                <div className="text-xs font-semibold" style={{ marginBottom: '0.25rem' }}>
                  {selectedConfig.title}
                </div>
                <div className="text-xs text-muted">
                  Colunas: {selectedConfig.headers.join(' • ')}
                </div>
              </div>

              {/* Botão Gerar */}
              <button
                className="btn btn-primary w-full"
                onClick={handleGenerate}
                disabled={isGenerating}
                style={{ gap: '0.5rem', justifyContent: 'center' }}
              >
                {isGenerating ? (
                  <>
                    <div className="spinner" style={{ width: 16, height: 16 }} />
                    Gerando...
                  </>
                ) : (
                  <>
                    <Download size={16} />
                    Gerar Relatório
                  </>
                )}
              </button>
            </div>

            {/* Resultado */}
            {lastResult && (
              <div className="card" style={{
                borderColor: 'var(--success-500)',
                background: 'rgba(64, 192, 87, 0.05)',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                  <CheckCircle size={24} style={{ color: 'var(--success-500)', flexShrink: 0 }} />
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 'var(--font-size-sm)' }}>
                      Relatório gerado com sucesso!
                    </div>
                    <div className="text-xs text-muted" style={{ marginTop: '0.15rem' }}>
                      {lastResult.rows} registro(s) exportados • {lastResult.fileName}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Preview de dados */}
        <div className="card" style={{ marginTop: '1.5rem' }}>
          <div className="card-header">
            <h3 className="card-title"><Database size={16} /> Prévia dos Dados</h3>
            <span className="badge badge-info" style={{ fontSize: '0.7rem' }}>
              {previewCount} registro(s) disponíveis
            </span>
          </div>

          {isLoadingPreview ? (
            <div style={{ display: 'flex', justifyContent: 'center', padding: '2rem' }}>
              <div className="spinner" style={{ width: 24, height: 24 }} />
            </div>
          ) : previewCount === 0 ? (
            <div style={{
              display: 'flex', flexDirection: 'column', alignItems: 'center',
              padding: '2rem', color: 'var(--text-muted)',
            }}>
              <AlertCircle size={36} style={{ marginBottom: '0.75rem', opacity: 0.5 }} />
              <div style={{ fontWeight: 600, fontSize: 'var(--font-size-sm)' }}>
                Nenhum registro encontrado
              </div>
              <div className="text-xs text-muted" style={{ marginTop: '0.25rem', textAlign: 'center' }}>
                Não há dados de "{reportTypeOptions.find(o => o.value === selectedType)?.label}" para os filtros selecionados.
                {dataInicio || dataFim ? ' Tente alterar o período.' : ''}
              </div>
            </div>
          ) : (
            <>
              <div className="table-container">
                <table className="table" style={{ fontSize: 'var(--font-size-xs)' }}>
                  <thead>
                    <tr>
                      {selectedConfig.headers.slice(0, 5).map((h, i) => (
                        <th key={i}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {previewData.map((row, ri) => (
                      <tr key={ri}>
                        {selectedConfig.columns.slice(0, 5).map((col, ci) => {
                          let val = row[col];
                          // Resolver nested objects (assistida.nome_completo etc)
                          if (val === undefined && col.includes('_nome')) {
                            const baseKey = col.replace('_nome', '');
                            val = row[baseKey]?.nome_completo || row[baseKey]?.nome || '';
                          }
                          if (val === undefined) val = row[col] ?? '—';
                          // Formatar datas
                          if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(val)) {
                            try { val = format(new Date(val), 'dd/MM/yy HH:mm', { locale: ptBR }); } catch { /* keep */ }
                          }
                          // Booleans
                          if (val === true) val = 'Sim';
                          if (val === false) val = 'Não';
                          return (
                            <td key={ci} style={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {String(val || '—')}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {previewCount > 5 && (
                <div className="text-xs text-muted" style={{ padding: '0.75rem', textAlign: 'center' }}>
                  Mostrando 5 de {previewCount} registros. Gere o relatório para ver todos.
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
