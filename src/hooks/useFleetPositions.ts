import { useEffect, useRef, useState, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import type { FleetViatura } from '../components/FleetMap/types';
import { BATCH_FLUSH_MS } from '../components/FleetMap/constants';

// ── Types ───────────────────────────────────────────────────────────────────────

interface AdminLocationRow {
    admin_id: string;
    nome: string;
    latitude: number;
    longitude: number;
    direcao?: number;
    velocidade?: number;
    is_patrolling: boolean;
    updated_at?: string;
    tipo?: string;
}

interface UseFleetPositionsOptions {
    cidadeId?: string;
    enabled?: boolean;
    pollIntervalMs?: number;
}

// ── Hook ────────────────────────────────────────────────────────────────────────

export function useFleetPositions({
    cidadeId,
    enabled = true,
    pollIntervalMs = 5000,
}: UseFleetPositionsOptions = {}) {
    const [viaturas, setViaturas] = useState<FleetViatura[]>([]);
    const batchBuffer = useRef<Map<string, AdminLocationRow>>(new Map());
    const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    // ── Batch flush — collects updates and emits in batch ────────────────

    const flushBatch = useCallback(() => {
        const buffer = batchBuffer.current;
        if (buffer.size === 0) return;

        const now = Date.now();
        const updates = new Map<string, FleetViatura>();

        buffer.forEach((row, id) => {
            if (row.tipo === 'coordenador') return;

            updates.set(id, {
                id: row.admin_id,
                lat: row.latitude,
                lng: row.longitude,
                bearing: row.direcao ?? 0,
                name: row.nome || 'Viatura',
                isPatrolling: row.is_patrolling,
                speed: row.velocidade ?? 0,
                lastUpdate: now,
            });
        });

        buffer.clear();

        setViaturas(prev => {
            const merged = new Map<string, FleetViatura>();
            // Keep existing
            prev.forEach(v => merged.set(v.id, v));
            // Apply updates
            updates.forEach((v, id) => merged.set(id, v));
            return Array.from(merged.values());
        });
    }, []);

    const scheduleFlush = useCallback(() => {
        if (flushTimer.current) return;
        flushTimer.current = setTimeout(() => {
            flushTimer.current = null;
            flushBatch();
        }, BATCH_FLUSH_MS);
    }, [flushBatch]);

    // ── Realtime subscription ───────────────────────────────────────────────

    useEffect(() => {
        if (!enabled) return;

        const channel = supabase
            .channel('fleet-positions')
            .on(
                'postgres_changes',
                {
                    event: 'UPDATE',
                    schema: 'public',
                    table: 'admin_locations',
                    ...(cidadeId ? { filter: `cidade_id=eq.${cidadeId}` } : {}),
                },
                (payload) => {
                    const row = payload.new as AdminLocationRow;
                    if (!row.admin_id || !row.latitude || !row.longitude || row.tipo === 'coordenador') return;
                    batchBuffer.current.set(row.admin_id, row);
                    scheduleFlush();
                },
            )
            .subscribe();

        return () => {
            supabase.removeChannel(channel);
            if (flushTimer.current) {
                clearTimeout(flushTimer.current);
                flushTimer.current = null;
            }
        };
    }, [enabled, cidadeId, scheduleFlush]);

    // ── Polling fallback (for positions that may not trigger realtime) ───

    useEffect(() => {
        if (!enabled) return;

        const poll = async () => {
            try {
                let query = supabase
                    .from('admin_locations')
                    .select('*, usuarios(tipo)'); // Adicionado select para o tipo do usuário

                if (cidadeId) {
                    query = query.eq('cidade_id', cidadeId);
                }

                const { data, error } = await query;
                if (error || !data) return;

                const now = Date.now();
                const result: FleetViatura[] = data
                    .filter((r: any) => r.latitude && r.longitude && r.usuarios?.tipo !== 'coordenador') // Filtra coordenadores
                    .map((r: any) => ({
                        id: r.admin_id,
                        lat: r.latitude,
                        lng: r.longitude,
                        bearing: r.direcao ?? 0,
                        name: r.nome || 'Viatura',
                        isPatrolling: r.is_patrolling ?? false,
                        speed: r.velocidade ?? 0,
                        lastUpdate: now,
                    }));

                setViaturas(result);
            } catch {
                // Silently ignore polling errors
            }
        };

        poll(); // Initial fetch
        const interval = setInterval(poll, pollIntervalMs);

        return () => clearInterval(interval);
    }, [enabled, cidadeId, pollIntervalMs]);

    // ── Remove stale viaturas (no update in 2 minutes) ──────────────────

    useEffect(() => {
        if (!enabled) return;

        const cleanup = setInterval(() => {
            const cutoff = Date.now() - 120_000;
            setViaturas(prev => prev.filter(v => v.lastUpdate > cutoff));
        }, 30_000);

        return () => clearInterval(cleanup);
    }, [enabled]);

    return { viaturas };
}
