import { useState, useEffect } from 'react';
import { FileText, Search, Filter, ChevronLeft, ChevronRight, Clock, User, Eye, Info } from 'lucide-react';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import useAuthStore from '../store/authStore';
import { fetchAuditLogs, auditActionLabels, auditActionColors } from '../services/auditService';
import type { AuditLog, AuditAction } from '../types';

export default function AuditoriaPage() {
  const { profile, selectedCityId, isMaster } = useAuthStore();
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [isVirtualMode, setIsVirtualMode] = useState(false);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const [filterAcao, setFilterAcao] = useState<AuditAction | ''>('');
  const [filterDataInicio, setFilterDataInicio] = useState('');
  const [filterDataFim, setFilterDataFim] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const pageSize = 30;

  const targetCityId = isMaster() ? (selectedCityId || profile?.cidade_id) : profile?.cidade_id;

  useEffect(() => {
    loadLogs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, selectedCityId, profile?.cidade_id]);

  const loadLogs = async () => {
    setIsLoading(true);
    try {
      const { data, count, isVirtual } = await fetchAuditLogs({
        cidadeId: targetCityId,
        acao: filterAcao || null,
        dataInicio: filterDataInicio || null,
        dataFim: filterDataFim ? filterDataFim + 'T23:59:59' : null,
        limit: pageSize,
        offset: page * pageSize,
      });
      setLogs(data as AuditLog[]);
      setTotalCount(count);
      setIsVirtualMode(isVirtual);
    } catch (err) {
      console.error('Erro ao buscar logs:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleFilter = () => {
    setPage(0);
    loadLogs();
  };

  const filteredLogs = search
    ? logs.filter(l =>
      (l.usuario?.nome || '').toLowerCase().includes(search.toLowerCase()) ||
      (l.acao || '').toLowerCase().includes(search.toLowerCase()) ||
      (l.entidade_tipo || '').toLowerCase().includes(search.toLowerCase())
    )
    : logs;

  const totalPages = Math.ceil(totalCount / pageSize);

  const badgeColor = (acao: string) => {
    const c = auditActionColors[acao] || 'neutral';
    return `badge-${c === 'red' ? 'danger' : c === 'yellow' ? 'warning' : c === 'green' ? 'success' : c === 'blue' ? 'info' : 'neutral'}`;
  };

  return (
    <>
      <div className="header">
        <h1 className="header-title">Auditoria</h1>
      </div>
      <div className="page-content">
        <div className="page-header">
          <h2 className="page-title">Histórico de Auditoria</h2>
          <p className="page-description">Registro completo de todas as ações realizadas no sistema.</p>
        </div>

        {/* Filtros */}
        <div className="card" style={{ marginBottom: '1rem' }}>
          <div className="card-header">
            <h3 className="card-title"><Filter size={16} /> Filtros</h3>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'flex-end' }}>
            <div style={{ flex: '1 1 200px' }}>
              <label className="form-label" style={{ fontSize: 'var(--font-size-xs)', marginBottom: '0.25rem', display: 'block' }}>Buscar</label>
              <div style={{ position: 'relative' }}>
                <Search size={14} style={{ position: 'absolute', left: '0.75rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                <input
                  className="form-input"
                  style={{ paddingLeft: '2rem' }}
                  placeholder="Usuário, ação, entidade..."
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </div>
            </div>
            <div style={{ flex: '0 1 180px' }}>
              <label className="form-label" style={{ fontSize: 'var(--font-size-xs)', marginBottom: '0.25rem', display: 'block' }}>Ação</label>
              <select className="form-input" value={filterAcao} onChange={e => setFilterAcao(e.target.value as AuditAction | '')}>
                <option value="">Todas</option>
                {(Object.keys(auditActionLabels) as AuditAction[]).map(a => (
                  <option key={a} value={a}>{auditActionLabels[a]}</option>
                ))}
              </select>
            </div>
            <div style={{ flex: '0 1 160px' }}>
              <label className="form-label" style={{ fontSize: 'var(--font-size-xs)', marginBottom: '0.25rem', display: 'block' }}>De</label>
              <input type="date" className="form-input" value={filterDataInicio} onChange={e => setFilterDataInicio(e.target.value)} />
            </div>
            <div style={{ flex: '0 1 160px' }}>
              <label className="form-label" style={{ fontSize: 'var(--font-size-xs)', marginBottom: '0.25rem', display: 'block' }}>Até</label>
              <input type="date" className="form-input" value={filterDataFim} onChange={e => setFilterDataFim(e.target.value)} />
            </div>
            <button className="btn btn-primary btn-sm" onClick={handleFilter}>
              Filtrar
            </button>
          </div>
        </div>

        {/* Banner modo virtual */}
        {isVirtualMode && (
          <div style={{
            display: 'flex', alignItems: 'center', gap: '0.75rem',
            padding: '0.75rem 1rem', marginBottom: '1rem',
            background: 'var(--warning-50, #fef9c3)', border: '1px solid var(--warning-200, #fde68a)',
            borderRadius: 'var(--radius-lg)', fontSize: 'var(--font-size-sm)', color: 'var(--warning-700, #a16207)',
          }}>
            <Info size={18} style={{ flexShrink: 0 }} />
            <span>
              Exibindo auditoria reconstruída a partir dos dados existentes. Para auditoria completa em tempo real,
              execute a migration <strong>20260304_audit_log_and_reports.sql</strong> no Supabase.
            </span>
          </div>
        )}

        {/* Resumo */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
          <span className="text-sm text-muted">{totalCount} registro(s) encontrado(s)</span>
        </div>

        {/* Lista */}
        {isLoading ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: '3rem' }}>
            <div className="spinner" style={{ width: 32, height: 32 }} />
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="empty-state" style={{ padding: '3rem' }}>
            <FileText size={48} style={{ color: 'var(--text-muted)', marginBottom: '1rem' }} />
            <div className="empty-state-title">Nenhum registro encontrado</div>
            <div className="empty-state-text">Ajuste os filtros para visualizar os logs de auditoria.</div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {filteredLogs.map(log => (
              <div
                key={log.id}
                className="card"
                style={{ padding: '0.75rem 1rem', cursor: 'pointer' }}
                onClick={() => setExpandedId(expandedId === log.id ? null : log.id)}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                  <div style={{
                    width: 36, height: 36, borderRadius: 'var(--radius-full)',
                    background: 'var(--primary-50)', color: 'var(--primary-500)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0
                  }}>
                    <User size={16} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 600, fontSize: 'var(--font-size-sm)' }}>
                        {log.usuario?.nome || 'Sistema'}
                      </span>
                      <span className={`badge ${badgeColor(log.acao)}`} style={{ fontSize: '0.65rem' }}>
                        {auditActionLabels[log.acao] || log.acao}
                      </span>
                      <span className="badge badge-neutral" style={{ fontSize: '0.6rem' }}>
                        {log.entidade_tipo}
                      </span>
                    </div>
                    <div className="text-xs text-muted" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.15rem' }}>
                      <Clock size={11} />
                      {format(new Date(log.created_at), "dd/MM/yyyy 'às' HH:mm:ss", { locale: ptBR })}
                      {log.entidade_id && (
                        <span>• ID: {log.entidade_id.substring(0, 8)}...</span>
                      )}
                    </div>
                  </div>
                  <Eye size={14} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                </div>

                {/* Detalhes expandidos */}
                {expandedId === log.id && log.detalhes && (
                  <div style={{
                    marginTop: '0.75rem', padding: '0.75rem',
                    background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)',
                    fontSize: 'var(--font-size-xs)',
                  }}>
                    <strong>Detalhes:</strong>
                    <pre style={{
                      whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                      margin: '0.5rem 0 0', fontFamily: 'monospace', fontSize: '0.7rem',
                      color: 'var(--text-secondary)',
                    }}>
                      {JSON.stringify(log.detalhes, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Paginação */}
        {totalPages > 1 && (
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '1rem', marginTop: '1.5rem' }}>
            <button
              className="btn btn-ghost btn-sm"
              disabled={page === 0}
              onClick={() => setPage(p => Math.max(0, p - 1))}
            >
              <ChevronLeft size={16} /> Anterior
            </button>
            <span className="text-sm">
              Página {page + 1} de {totalPages}
            </span>
            <button
              className="btn btn-ghost btn-sm"
              disabled={page >= totalPages - 1}
              onClick={() => setPage(p => p + 1)}
            >
              Próximo <ChevronRight size={16} />
            </button>
          </div>
        )}
      </div>
    </>
  );
}
