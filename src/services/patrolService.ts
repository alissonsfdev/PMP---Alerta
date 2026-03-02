/**
 * patrolService.ts
 * 
 * Gerencia o tracking de localização do admin durante patrulha.
 * - Publica latitude/longitude na tabela admin_locations (Supabase Realtime)
 * - Só envia update se moveu >= 50 metros
 * - Auto check-in se ficar 60s a <= 50m de uma assistida
 */
import { supabase } from '../lib/supabase';

// ----- Haversine -----
export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371000;
    const toRad = (d: number) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Tracking de proximidade para check-in automático
interface ProximityEntry {
    assistidaId: string;
    enteredAt: number; // epoch ms
    checkedIn: boolean;
    checkinId?: string;
}

const CHECKIN_RADIUS_M = 50;
const CHECKIN_DWELL_MS = 120_000; // 2 minutos
const MIN_MOVE_M = 50; // só envia update para supabase se moveu >= 50m

let watchId: number | null = null;
let currentLat: number | null = null;
let currentLng: number | null = null;
let lastSentLat: number | null = null;
let lastSentLng: number | null = null;
let proximityMap: Map<string, ProximityEntry> = new Map();
let checkInterval: ReturnType<typeof setInterval> | null = null;
let patrolChannel: any = null;

interface PatrolOptions {
    dwellTimeMs?: number;
    scheduledVisitId?: string | null;
}

let currentSessionOptions: PatrolOptions = {
    dwellTimeMs: 120_000 // 2 minutes default
};

// Lista de assistidas com localização — atualizada externamente
let _assistidasList: { id: string; lat: number; lng: number; cidade_id: string }[] = [];

let patrolTotalTargets = 0;
let patrolCompletedTargets = new Set<string>();

export function getPatrolProgress() {
    return {
        total: patrolTotalTargets,
        completed: patrolCompletedTargets.size
    };
}

export function setAssistidasForCheckin(list: { id: string; lat: number; lng: number; cidade_id: string }[]) {
    _assistidasList = list;
}

export async function startPatrolTracking(adminId: string, cidadeId: string | undefined, adminName: string, targetCount: number = 0, options: PatrolOptions = {}) {
    if (watchId !== null) return; // já está tracking

    patrolTotalTargets = targetCount;
    patrolCompletedTargets.clear();
    currentSessionOptions = {
        dwellTimeMs: 120_000,
        ...options
    };

    // Upsert initial
    await supabase.from('admin_locations').upsert({
        admin_id: adminId,
        cidade_id: cidadeId,
        nome: adminName,
        latitude: 0,
        longitude: 0,
        is_patrolling: true,
    }, { onConflict: 'admin_id' });

    // Escuta externa (ex: Master encerrou a patrulha desse admin pela UI)
    patrolChannel = supabase.channel(`patrol_status_${adminId}`)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'admin_locations', filter: `admin_id=eq.${adminId}` }, (payload) => {
            if (payload.new && payload.new.is_patrolling === false) {
                // Alguém forçou o fim
                stopPatrolTracking(adminId, true);
                if (typeof window !== 'undefined') {
                    window.dispatchEvent(new Event('patrol-stopped-externally'));
                }
            }
        })
        .subscribe();

    watchId = navigator.geolocation.watchPosition(
        async (pos) => {
            const { latitude, longitude } = pos.coords;

            // Sempre atualiza as coordenadas locais e verifica proximidade em tempo real (sem throttling)
            currentLat = latitude;
            currentLng = longitude;
            checkProximity(latitude, longitude, adminId, cidadeId);

            // Throttling apenas para salvar no banco (Supabase Realtime)
            if (lastSentLat !== null && lastSentLng !== null) {
                const moved = haversineMeters(lastSentLat, lastSentLng, latitude, longitude);
                if (moved < MIN_MOVE_M) return; // não publicar no Supabase se não moveu o suficiente
            }

            lastSentLat = latitude;
            lastSentLng = longitude;

            // Publicar no Supabase (Realtime distribui para todos)
            await supabase.from('admin_locations').upsert({
                admin_id: adminId,
                cidade_id: cidadeId,
                nome: adminName,
                latitude,
                longitude,
                is_patrolling: true,
            }, { onConflict: 'admin_id' });
        },
        (err) => console.error('Patrol watch error:', err),
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
    );

    // Intervalo para verificar dwell time (se ficou no raio o tempo exigido)
    checkInterval = setInterval(() => {
        if (currentLat !== null && currentLng !== null) {
            processDwellCheckins(currentLat, currentLng, adminId, cidadeId);
        }
    }, 5000);
}

function checkProximity(lat: number, lng: number, _adminId: string, _cidadeId: string | undefined) {
    const now = Date.now();

    for (const a of _assistidasList) {
        const dist = haversineMeters(lat, lng, a.lat, a.lng);
        const entry = proximityMap.get(a.id);

        if (dist <= CHECKIN_RADIUS_M) {
            if (!entry) {
                proximityMap.set(a.id, { assistidaId: a.id, enteredAt: now, checkedIn: false });
            }
        } else {
            // Saiu do raio — remover e atualizar tempo de permanência se já tiver feito check-in
            if (entry) {
                if (entry.checkedIn && entry.checkinId) {
                    const minutesSpent = Math.round((now - entry.enteredAt) / 60000);
                    supabase.from('checkins_ronda').update({ tempo_permanencia_minutos: minutesSpent }).eq('id', entry.checkinId).then();
                }
                proximityMap.delete(a.id);
            }
        }
    }
}

async function processDwellCheckins(lat: number, lng: number, adminId: string, cidadeId: string | undefined) {
    const now = Date.now();

    for (const [id, entry] of proximityMap.entries()) {
        if (entry.checkedIn) continue;

        // Revalidar distância
        const a = _assistidasList.find(x => x.id === id);
        if (!a) { proximityMap.delete(id); continue; }

        const dist = haversineMeters(lat, lng, a.lat, a.lng);
        if (dist > CHECKIN_RADIUS_M) {
            proximityMap.delete(id);
            continue;
        }

        // Ficou tempo suficiente dentro do raio?
        const dwellRequired = currentSessionOptions.dwellTimeMs || 120_000;

        if (now - entry.enteredAt >= dwellRequired) {
            entry.checkedIn = true;
            patrolCompletedTargets.add(id);

            // Se for uma visita agendada, marcar como concluída no banco
            if (currentSessionOptions.scheduledVisitId) {
                supabase.from('visitas_agendadas').update({
                    status: 'concluida',
                    concluida_em: new Date().toISOString()
                }).eq('id', currentSessionOptions.scheduledVisitId).then();
            }

            // Registrar check-in automático inicial
            await supabase.from('checkins_ronda').insert({
                assistida_id: id,
                cidade_id: a.cidade_id, // Get exact city from the assistida
                admin_id: adminId,
                tipo: 'automatico',
                latitude: lat,
                longitude: lng,
                data_hora: new Date().toISOString(),
                distancia_residencia: Math.round(dist),
            }).select('id').single().then(({ data, error }) => {
                if (error) {
                    console.error('Erro ao registrar check-in automático:', error);
                } else if (data) {
                    console.log(`✅ PB computado para assistida ${id} (ID Checkin: ${data.id})`);
                    entry.checkinId = data.id;
                    // Dispara evento para abrir modal de relatório no mapa
                    if (typeof window !== 'undefined') {
                        window.dispatchEvent(new CustomEvent('patrol-checkin', { detail: { assistidaId: id, checkinId: data.id } }));
                    }
                }
            });
        }
    }
}

export async function stopPatrolTracking(adminId: string, skipDbUpdate: boolean = false) {
    if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
    }
    if (checkInterval) {
        clearInterval(checkInterval);
        checkInterval = null;
    }
    if (patrolChannel) {
        supabase.removeChannel(patrolChannel);
        patrolChannel = null;
    }

    currentLat = null;
    currentLng = null;
    lastSentLat = null;
    lastSentLng = null;
    proximityMap.clear();
    patrolTotalTargets = 0;
    patrolCompletedTargets.clear();

    // Marcar como não patrulhando (se não foi cancelado externamente)
    if (!skipDbUpdate) {
        await supabase.from('admin_locations').update({ is_patrolling: false }).eq('admin_id', adminId);
    }
}

export function isPatrolling(): boolean {
    return watchId !== null;
}
