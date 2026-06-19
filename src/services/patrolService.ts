/**

 * patrolService.ts

 * 

 * Gerencia o tracking de localização do admin durante patrulha.

 * FLUXO: UMA ASSISTIDA POR VEZ

 * - 1ª assistida de cada ciclo: aleatória

 * - 2ª em diante: mais próxima do operador

 * - Ciclos de no máximo 15 assistidas

 * - Se >15 assistidas e 2+ operadores: divide entre eles

 * - Monitora geofencing (raio 30m, permanência baseada no risco)

 *   -> Risco Baixo: 1 min | Médio: 1min30s | Alto/Crítico: 2 min

 * - Ao completar check-in, avança para a próxima automaticamente

 * - Quando ciclo completo, inicia novo ciclo com assistidas restantes

 * - Multi-operador: independentes, mas nunca no mesmo alvo ao mesmo tempo

 */

import { supabase } from '../lib/supabase';
import { updateViaturaPosition, removeViaturaPosition, cachePreCalculatedRoute, getCachedRoute, clearCachedRoute } from '../lib/redis';
import { addNativeGeofenceListener, addNativeLocationListener, addNativeTimerFinishedListener, addNativeStatusChangeListener, clearNativeCurrentTarget, isNativePatrolBridgeAvailable, setNativeCurrentTarget, setNativeCheckinRadius, setNativeRouteTargets, startNativePatrolTracking, startNativeVisitOverlay, stopNativePatrolTracking, stopNativeVisitOverlay, updateNativeVisitOverlay, getNativePatrolStatus, canDrawNativeOverlay, openNativeOverlayPermissionSettings, configureNativeCheckinApi } from '../plugins/patrolNativeBridge';



// ── Interface de Configuração ───────────────────────────────────────────

interface PatrolConfig {

    raio_checkin_patrulha_m: number;

    raio_checkin_visita_m: number;

    tempo_permanencia_baixo_s: number;

    tempo_permanencia_medio_s: number;

    tempo_permanencia_alto_s: number;

    tempo_permanencia_critico_s: number;

    tempo_permanencia_visita_s: number;

    max_pausas_por_periodo: number;

    minutos_antes_fim_relatorio: number;

    relatorio_final_obrigatorio: boolean;

}



// ── Constantes padrão (fallback) ────────────────────────────────────────

const DEFAULT_CHECKIN_RADIUS_M = 30;

const DEFAULT_SCHEDULED_VISIT_RADIUS_M = 30;

const DEFAULT_DWELL_TIME_BAIXO = 60_000;   // 1 minuto

const DEFAULT_DWELL_TIME_MEDIO = 90_000;   // 1 min 30s

const DEFAULT_DWELL_TIME_ALTO = 120_000;   // 2 minutos

const DEFAULT_DWELL_TIME_CRITICO = 120_000; // 2 minutos

const DEFAULT_MAX_PAUSAS = 1;

const MIN_MOVE_M = 50;

const MAX_CYCLE_SIZE = 15;

const PATROL_CONFIG_REFRESH_INTERVAL_MS = 15_000;

const PATROL_STATE_KEY = 'pmp-patrol-state';

const PATROL_PENDING_REPORTS_KEY = 'pmp-patrol-pending-reports';
const COLD_FLOW_MIN_INTERVAL_MS = 15000;
const COLD_FLOW_MIN_DISTANCE_M = 60;

type PatrolNavigationState = 'IDLE' | 'ROUTE_SELECTED' | 'NAVIGATING' | 'ARRIVED' | 'VISIT_RUNNING' | 'VISIT_FINISHED';



// ── Configuração dinâmica carregada do banco ────────────────────────────

let _patrolConfig: PatrolConfig | null = null;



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



export function sortByDistanceFromOperator<T extends { lat: number; lng: number }>(

    targets: T[],

    operatorLat: number,

    operatorLng: number

): T[] {

    return [...targets].sort((a, b) => {

        const distA = haversineMeters(operatorLat, operatorLng, a.lat, a.lng);

        const distB = haversineMeters(operatorLat, operatorLng, b.lat, b.lng);

        return distA - distB;

    });

}



/** Shuffle aleatório (Fisher-Yates) */

function shuffleArray<T>(arr: T[]): T[] {

    const a = [...arr];

    for (let i = a.length - 1; i > 0; i--) {

        const j = Math.floor(Math.random() * (i + 1));

        [a[i], a[j]] = [a[j], a[i]];

    }

    return a;

}



// ── Interfaces ──────────────────────────────────────────────────────────



interface ProximityEntry {

    assistidaId: string;

    enteredAt: number;

    checkedIn: boolean;

    checkinId?: string;

    // Geofence 3 zonas
    approachTriggered: boolean;   // Já disparou pré-cálculo na zona 120m?
    exitTriggered: boolean;       // Já registrou saída na zona 50m?
    checkoutAt?: number;          // Timestamp de saída após check-in

}



interface AssistidaTarget {

    id: string;

    lat: number;

    lng: number;

    cidade_id: string;

    nome?: string;

    nivelRisco?: 'baixo' | 'medio' | 'alto' | 'critico';

}



// ── Funções de configuração dinâmica ────────────────────────────────────



/** Carrega configuração de patrulha do banco */

export async function loadPatrolConfig(cidadeId: string): Promise<void> {

    try {

        const { data } = await supabase

            .from('configuracao_rondas')

            .select('*')

            .eq('cidade_id', cidadeId)

            .maybeSingle();



        if (data) {

            _patrolConfig = {

                raio_checkin_patrulha_m: data.raio_checkin_patrulha_m,

                raio_checkin_visita_m: data.raio_checkin_visita_m,

                tempo_permanencia_baixo_s: data.tempo_permanencia_baixo_s,

                tempo_permanencia_medio_s: data.tempo_permanencia_medio_s,

                tempo_permanencia_alto_s: data.tempo_permanencia_alto_s,

                tempo_permanencia_critico_s: data.tempo_permanencia_critico_s,

                tempo_permanencia_visita_s: data.tempo_permanencia_visita_s,

                max_pausas_por_periodo: data.max_pausas_por_periodo,

                minutos_antes_fim_relatorio: data.minutos_antes_fim_relatorio,

                relatorio_final_obrigatorio: data.relatorio_final_obrigatorio

            };

            console.log('[patrolService] ⚙️ Configuração carregada:', _patrolConfig);

            // Sync checkin radius to native service
            const radius = data.raio_checkin_patrulha_m || DEFAULT_CHECKIN_RADIUS_M;
            void setNativeCheckinRadius(radius).catch(() => undefined);

        } else {

            _patrolConfig = null;

            console.log('[patrolService] ⚙️ Usando configuração padrão (fallback)');

        }

    } catch (error) {

        console.error('[patrolService] ❌ Erro ao carregar config:', error);

        _patrolConfig = null;

    }

}



/** Retorna raio de check-in para patrulha (metros) */

function getCheckinRadiusM(): number {

    // Se for visita agendada, usa raio específico

    if (_scheduledVisitId) {

        return _patrolConfig?.raio_checkin_visita_m ?? DEFAULT_SCHEDULED_VISIT_RADIUS_M;

    }

    // Patrulha regular

    return _patrolConfig?.raio_checkin_patrulha_m ?? DEFAULT_CHECKIN_RADIUS_M;

}



/** Retorna raio de check-in para visita (metros) */

export function getVisitRadiusM(): number {

    return _patrolConfig?.raio_checkin_visita_m ?? DEFAULT_SCHEDULED_VISIT_RADIUS_M;

}



/** Retorna o dwell time em ms baseado no nível de risco */

function getDwellTimeMs(risco?: string): number {

    const config = _patrolConfig;

    switch (risco) {

        case 'alto':

            return (config?.tempo_permanencia_alto_s ?? 120) * 1000;

        case 'critico':

            return (config?.tempo_permanencia_critico_s ?? 120) * 1000;

        case 'medio':

            return (config?.tempo_permanencia_medio_s ?? 90) * 1000;

        case 'baixo':
            return (config?.tempo_permanencia_baixo_s ?? 60) * 1000;

        default:

            return (config?.tempo_permanencia_baixo_s ?? 60) * 1000;

    }

}



/** Retorna tempo de permanência para visita (ms) */

export function getVisitDwellTimeMs(): number {

    return (_patrolConfig?.tempo_permanencia_visita_s ?? 300) * 1000;

}



/** Retorna máximo de pausas por período */

export function getMaxPausasPorPeriodo(): number {

    return _patrolConfig?.max_pausas_por_periodo ?? DEFAULT_MAX_PAUSAS;

}



/** Retorna se relatório final é obrigatório */

export function isRelatorioFinalObrigatorio(): boolean {

    return _patrolConfig?.relatorio_final_obrigatorio ?? false;

}



/** Sincroniza progresso da patrulha no banco para Master/Coordenador verem */

function syncPatrolProgress() {

    if (!_adminId || !isPatrolling()) return;



    // Verificar se está dentro do raio (dwell ativo)

    const currentEntry = _currentTargetId ? proximityMap.get(_currentTargetId) : null;

    const currentTarget = _currentTargetId ? _assistidasList.find(a => a.id === _currentTargetId) : null;

    const dwellRequired = currentTarget

        ? (_scheduledVisitId ? _dwellTimeMs : getDwellTimeMs(currentTarget.nivelRisco))

        : 0;



    supabase.from('admin_locations').update({

        patrol_visited: _visitedIds.size,

        patrol_total: _targetQueue.length,

        patrol_cycle: _cycleNumber,

        patrol_dwell_start: currentEntry && !currentEntry.checkedIn ? new Date(currentEntry.enteredAt).toISOString() : null,

        patrol_dwell_required_s: Math.round(dwellRequired / 1000),

        patrol_target_name: currentTarget?.nome || null,

        // Fase 6: campos expandidos
        patrol_fila_restante: _targetQueue.filter(t => !_visitedIds.has(t.id)).length,
        patrol_checkins_realizados: _globalVisitedIds.size,
        patrol_assistida_atual_id: _currentTargetId || null,

    }).eq('admin_id', _adminId).then(() => { /* fire and forget */ });

}

// ── Fila Dinâmica Persistida (patrulha_fila) ────────────────────────────

let _filaSyncDebounce: ReturnType<typeof setTimeout> | null = null;
const FILA_SYNC_DEBOUNCE_MS = 5000;

/** Sincroniza a fila in-memory com a tabela patrulha_fila (debounced) */
function syncFilaToDb() {
    if (!_adminId || !_currentRotaId) return;

    if (_filaSyncDebounce) clearTimeout(_filaSyncDebounce);
    _filaSyncDebounce = setTimeout(() => {
        const items = _targetQueue.map((t, idx) => ({
            assistida_id: t.id,
            ordem: idx + 1,
            status: _visitedIds.has(t.id) ? 'visitada' : (t.id === _currentTargetId ? 'em_atendimento' : 'pendente'),
        }));

        supabase.rpc('sync_patrulha_fila', {
            p_rota_id: _currentRotaId,
            p_admin_id: _adminId,
            p_items: items,
        }).then(({ error }) => {
            if (error) console.warn('[patrolService] Erro ao sincronizar fila:', error.message);
        });
    }, FILA_SYNC_DEBOUNCE_MS);
}

/** Atualiza status de uma assistida na fila */
function updateFilaItemStatus(assistidaId: string, status: 'pendente' | 'em_atendimento' | 'visitada' | 'cancelada') {
    if (!_adminId || !_currentRotaId) return;

    supabase.from('patrulha_fila')
        .update({ status, atualizado_em: new Date().toISOString() })
        .eq('rota_id', _currentRotaId)
        .eq('assistida_id', assistidaId)
        .then(({ error }) => {
            if (error) console.warn('[patrolService] Erro ao atualizar item da fila:', error.message);
        });
}

/** Retorna minutos antes do fim para solicitar relatório */

export function getMinutosAntesRelatorio(): number {

    return _patrolConfig?.minutos_antes_fim_relatorio ?? 10;

}



export interface ManualRadiusCheckResult {

    ok: boolean;

    inRange: boolean;

    distanceMeters?: number;

    requiredRadiusMeters?: number;

    targetName?: string;

    reason?: string;

}



export async function verifyCurrentTargetRadiusManually(): Promise<ManualRadiusCheckResult> {

    if (!_currentTargetId) {

        return { ok: false, inRange: false, reason: 'Nenhum alvo ativo no momento.' };

    }



    const target = _assistidasList.find(a => a.id === _currentTargetId);

    if (!target) {

        return { ok: false, inRange: false, reason: 'Alvo ativo não encontrado.' };

    }



    let position: GeolocationPosition;

    try {

        position = await new Promise<GeolocationPosition>((resolve, reject) => {

            navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });

        });

    } catch {

        return { ok: false, inRange: false, reason: 'Não foi possível obter sua localização atual.' };

    }



    const lat = position.coords.latitude;

    const lng = position.coords.longitude;

    currentLat = lat;

    currentLng = lng;



    const requiredRadiusMeters = getCheckinRadiusM();

    const distanceMeters = haversineMeters(lat, lng, target.lat, target.lng);

    const inRange = distanceMeters <= requiredRadiusMeters;



    if (inRange) {

        const now = Date.now();

        const entry = proximityMap.get(target.id);

        if (!entry) {

            proximityMap.set(target.id, {

                assistidaId: target.id,

                enteredAt: now,

                checkedIn: false,

                approachTriggered: false,

                exitTriggered: false

            });

        } else if (!entry.checkedIn) {

            proximityMap.set(target.id, entry);

        }



        checkProximity(lat, lng, _adminId, _cidadeId);

        await processDwellCheckins(lat, lng, _adminId, _cidadeId);

    } else {

        proximityMap.delete(target.id);

    }



    return {

        ok: true,

        inRange,

        distanceMeters: Math.round(distanceMeters),

        requiredRadiusMeters,

        targetName: target.nome

    };

}



// Função getCheckinRadiusM() já definida acima (linha 136)



interface PersistedPatrolState {

    adminId: string;

    cidadeId: string | undefined;

    adminName: string;

    // Todas as assistidas atribuídas

    allTargets: AssistidaTarget[];

    // Lote atual do ciclo (máx 15)

    targetQueue: AssistidaTarget[];

    // IDs já visitados neste ciclo

    visitedIds: string[];

    // IDs visitados em todos os ciclos da sessão

    globalVisitedIds: string[];

    // Alvo atual (o que está navegando agora)

    currentTargetId: string | null;

    // Número do ciclo atual

    cycleNumber: number;

    // Total de assistidas atribuídas

    totalAssistidas: number;

    dwellTimeMs: number;

    scheduledVisitId: string | null;

    navigationState?: PatrolNavigationState;

    timestamp: number;

}



// ── Persistência ────────────────────────────────────────────────────────



let _saveDebounceTimer: ReturnType<typeof setTimeout> | null = null;

const SAVE_DEBOUNCE_MS = 2000;



function savePatrolState(): void {

    if (!_adminId) return;

    const state: PersistedPatrolState = {

        adminId: _adminId,

        cidadeId: _cidadeId,

        adminName: _adminName,

        allTargets: _allTargets,

        targetQueue: _targetQueue,

        visitedIds: Array.from(_visitedIds),

        globalVisitedIds: Array.from(_globalVisitedIds),

        currentTargetId: _currentTargetId,

        cycleNumber: _cycleNumber,

        totalAssistidas: _totalAssistidas,

        dwellTimeMs: _dwellTimeMs,

        scheduledVisitId: _scheduledVisitId,

        navigationState: _navigationState,

        timestamp: Date.now(),

    };



    try { localStorage.setItem(PATROL_STATE_KEY, JSON.stringify(state)); } catch { /* */ }



    if (_saveDebounceTimer) clearTimeout(_saveDebounceTimer);

    _saveDebounceTimer = setTimeout(() => {

        supabase.from('admin_locations')

            .update({ patrol_state: state as any })

            .eq('admin_id', _adminId)

            .then(({ error }) => {

                if (error) console.warn('[patrolService] Falha ao salvar estado:', error.message);

            });

    }, SAVE_DEBOUNCE_MS);

}



async function loadPatrolStateAsync(adminId?: string): Promise<PersistedPatrolState | null> {

    try {

        const raw = localStorage.getItem(PATROL_STATE_KEY);

        if (raw) {

            const state: PersistedPatrolState = JSON.parse(raw);

            if (Date.now() - state.timestamp <= 12 * 60 * 60 * 1000) return state;

            localStorage.removeItem(PATROL_STATE_KEY);

        }

    } catch { localStorage.removeItem(PATROL_STATE_KEY); }



    const id = adminId || _adminId;

    if (!id) return null;

    try {

        const { data } = await supabase

            .from('admin_locations')

            .select('patrol_state')

            .eq('admin_id', id)

            .maybeSingle();

        if (data?.patrol_state) {

            const state = data.patrol_state as unknown as PersistedPatrolState;

            if (Date.now() - state.timestamp <= 12 * 60 * 60 * 1000) {

                try { localStorage.setItem(PATROL_STATE_KEY, JSON.stringify(state)); } catch { /* */ }

                return state;

            }

        }

    } catch { /* */ }

    return null;

}



function loadPatrolStateSync(): PersistedPatrolState | null {

    try {

        const raw = localStorage.getItem(PATROL_STATE_KEY);

        if (!raw) return null;

        const state: PersistedPatrolState = JSON.parse(raw);

        if (Date.now() - state.timestamp > 12 * 60 * 60 * 1000) {

            localStorage.removeItem(PATROL_STATE_KEY);

            return null;

        }

        return state;

    } catch {

        localStorage.removeItem(PATROL_STATE_KEY);

        return null;

    }

}



function clearPatrolState(): void {

    localStorage.removeItem(PATROL_STATE_KEY);

    localStorage.removeItem(PATROL_PENDING_REPORTS_KEY);

    if (_saveDebounceTimer) { clearTimeout(_saveDebounceTimer); _saveDebounceTimer = null; }

    if (_adminId) {

        supabase.from('admin_locations')

            .update({ patrol_state: null, pending_reports: null, current_target_assistida_id: null })

            .eq('admin_id', _adminId)

            .then(() => { /* fire and forget */ });

    }

}



export function savePendingReports(reports: { checkinId: string; assistidaId: string }[]): void {

    try { localStorage.setItem(PATROL_PENDING_REPORTS_KEY, JSON.stringify(reports)); } catch { /* */ }

    if (_adminId) {

        supabase.from('admin_locations')

            .update({ pending_reports: reports as any })

            .eq('admin_id', _adminId)

            .then(() => { /* fire and forget */ });

    }

}



export async function loadPendingReportsAsync(adminId?: string): Promise<{ checkinId: string; assistidaId: string }[]> {

    try {

        const raw = localStorage.getItem(PATROL_PENDING_REPORTS_KEY);

        if (raw) {

            const arr = JSON.parse(raw);

            if (Array.isArray(arr) && arr.length > 0) return arr;

        }

    } catch { /* */ }

    const id = adminId || _adminId;

    if (!id) return [];

    try {

        const { data } = await supabase.from('admin_locations').select('pending_reports').eq('admin_id', id).maybeSingle();

        if (data?.pending_reports && Array.isArray(data.pending_reports)) {

            const reports = data.pending_reports as unknown as { checkinId: string; assistidaId: string }[];

            try { localStorage.setItem(PATROL_PENDING_REPORTS_KEY, JSON.stringify(reports)); } catch { /* */ }

            return reports;

        }

    } catch { /* */ }

    return [];

}



export function loadPendingReports(): { checkinId: string; assistidaId: string }[] {

    try {

        const raw = localStorage.getItem(PATROL_PENDING_REPORTS_KEY);

        return raw ? JSON.parse(raw) : [];

    } catch { return []; }

}



export function hasSavedPatrolState(): boolean {

    return loadPatrolStateSync() !== null;

}



export async function hasSavedPatrolStateAsync(adminId?: string): Promise<boolean> {

    return (await loadPatrolStateAsync(adminId)) !== null;

}



export function getSavedPatrolState(): PersistedPatrolState | null {

    return loadPatrolStateSync();

}



// ── Estado em memória ───────────────────────────────────────────────────



let watchId: number | null = null;

let currentLat: number | null = null;

let currentLng: number | null = null;

let lastSentLat: number | null = null;

let lastSentLng: number | null = null;

const proximityMap: Map<string, ProximityEntry> = new Map();

let checkInterval: ReturnType<typeof setInterval> | null = null;

let patrolChannel: any = null;
let assistidaLocationChannel: any = null;
let _broadcastChannel: any = null;
let _locationBuffer: { lat: number; lng: number; bearing?: number; speed?: number; timestamp: number }[] = [];
const BATCH_FLUSH_INTERVAL_MS = 30000;
let _lastFlushAt = 0;
let _lastColdPersistAt = 0;



let _adminId: string = '';

let _cidadeId: string | undefined = undefined;

let _adminName: string = '';
const NATIVE_WATCH_SENTINEL = -999;
let removeNativeLocationListener: (() => void) | null = null;
let removeNativeGeofenceListener: (() => void) | null = null;
let removeNativeTimerListener: (() => void) | null = null;
let removeNativeStatusListener: (() => void) | null = null;



// ── Novo: estado de fila (uma por vez) ──────────────────────────────────

let _allTargets: AssistidaTarget[] = [];       // TODAS as assistidas atribuídas a este operador

let _targetQueue: AssistidaTarget[] = [];       // Lote atual do ciclo (máx 15)

let _visitedIds: Set<string> = new Set();       // Visitadas no ciclo atual

let _globalVisitedIds: Set<string> = new Set(); // Visitadas em TODOS os ciclos desta sessão

let _currentTargetId: string | null = null;

let _cycleNumber: number = 1;

let _totalAssistidas: number = 0;

let _dwellTimeMs: number = DEFAULT_DWELL_TIME_BAIXO;

let _scheduledVisitId: string | null = null;
let _navigationState: PatrolNavigationState = 'IDLE';

let _lastPatrolConfigSyncAt = 0;

/* ── Sync JS state with native TrackingManager on resume ── */
async function syncWithNativeState(): Promise<void> {
    if (!isNativePatrolBridgeAvailable()) return;
    try {
        const nativeStatus = await getNativePatrolStatus();
        if (!nativeStatus) return;

        const nativeTargetId = nativeStatus.targetId ?? null;
        // If native already advanced to a different target, reconcile
        if (nativeTargetId && nativeTargetId !== _currentTargetId) {
            console.log(`[patrolService] 🔄 syncWithNativeState: native targetId=${nativeTargetId}, JS targetId=${_currentTargetId} — reconciling`);
            // Mark previous JS target as visited if it was different and not already visited
            if (_currentTargetId && !_visitedIds.has(_currentTargetId)) {
                _visitedIds.add(_currentTargetId);
                _globalVisitedIds.add(_currentTargetId);
            }
            _currentTargetId = nativeTargetId;
            const target = _targetQueue.find(t => t.id === nativeTargetId);
            if (target) {
                _assistidasList = [target];
                subscribeCurrentTargetLocationRealtime();
                setNavigationState(nativeStatus.checkinActive ? 'VISIT_RUNNING' : 'NAVIGATING');
            }
            proximityMap.clear();
            savePatrolState();
            syncPatrolProgress();
            if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('patrol-target-changed', {
                    detail: { targetId: nativeTargetId, targetName: nativeStatus.targetName, targetLat: nativeStatus.targetLat, targetLng: nativeStatus.targetLng }
                }));
            }
        } else if (nativeTargetId && nativeTargetId === _currentTargetId && nativeStatus.checkinActive && _navigationState !== 'VISIT_RUNNING') {
            // Same target but native is in checkin mode and JS hasn't noticed
            setNavigationState('VISIT_RUNNING');
        }
    } catch (err) {
        console.warn('[patrolService] syncWithNativeState error:', err);
    }
}

// ── Anti-falso check-in: estado de velocidade e direção ─────────────────
let _lastGpsSpeed: number | null = null;       // m/s (raw do GPS)
let _lastGpsHeading: number | null = null;     // graus
let _headingHistory: { heading: number; timestamp: number }[] = [];
const HEADING_HISTORY_WINDOW_MS = 30_000;       // Janela de 30s para variância de direção
const MAX_CHECKIN_SPEED_KMH = 10;               // Velocidade máxima para check-in válido
const MAX_HEADING_VARIANCE_DEG = 90;            // Variância máxima de direção

// ── Geofence: raios das 3 zonas ─────────────────────────────────────────
const APPROACH_RADIUS_M = 120;                  // Zona de aproximação
const EXIT_RADIUS_M = 50;                       // Zona de saída (pós check-in)

// Compatibilidade com código antigo

let patrolTotalTargets = 0;

let patrolCompletedTargets = new Set<string>();

let _assistidasList: AssistidaTarget[] = [];



interface PatrolOptions {

    dwellTimeMs?: number;

    scheduledVisitId?: string | null;

}



let currentSessionOptions: PatrolOptions = {

    dwellTimeMs: DEFAULT_DWELL_TIME_BAIXO

};



// ── Getters públicos ────────────────────────────────────────────────────



export function getPatrolProgress() {
    const totalCurrent = _targetQueue.length || patrolTotalTargets;
    const completedCurrent = _visitedIds.size || patrolCompletedTargets.size;

    return {
        total: totalCurrent > 0 ? totalCurrent : 0,
        completed: completedCurrent > 0 ? completedCurrent : 0,
        totalAll: _allTargets.length || _totalAssistidas || 0,
        globalCompleted: _globalVisitedIds.size || 0,
        cycleNumber: _cycleNumber || 1,
    };
}



export function getCompletedTargetIds(): string[] {

    return Array.from(_visitedIds.size > 0 ? _visitedIds : patrolCompletedTargets);

}



export function getCurrentTargetId(): string | null {

    return _currentTargetId;

}



export function getCurrentTarget(): AssistidaTarget | null {

    if (!_currentTargetId) return null;

    return _assistidasList.find(a => a.id === _currentTargetId) || null;

}

export function getNavigationState(): PatrolNavigationState {
    return _navigationState;
}

function setNavigationState(nextState: PatrolNavigationState): void {
    if (_navigationState === nextState) return;
    _navigationState = nextState;
    savePatrolState();
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('patrol-navigation-state', {
            detail: { state: _navigationState, targetId: _currentTargetId }
        }));
    }
}

function getOverlayMode(): 'patrulha' | 'visita' | 'sos' {
    return _scheduledVisitId ? 'visita' : 'patrulha';
}

function getOverlayTitle(target?: AssistidaTarget | null): string {
    const total = _targetQueue.length || _totalAssistidas || 0;
    const visited = _visitedIds.size;
    const currentStep = Math.min(total, visited + 1);
    const cycleLabel = `Ciclo ${_cycleNumber} • ${currentStep}/${Math.max(total, 1)}`;
    const targetName = target?.nome || 'Assistida';
    return `${cycleLabel} • ${targetName}`;
}



export function getScheduledVisitId(): string | null {

    return _scheduledVisitId;

}



export function getCycleNumber(): number {

    return _cycleNumber;

}



/**

 * Atualiza as coordenadas de uma assistida na rota ativa

 * Chamado quando a localização da assistida muda (cadastro ou temporária)

 */

export function updateAssistidaLocation(assistidaId: string, newLat: number, newLng: number): void {

    if (!isPatrolling()) return;



    // Atualizar na lista principal

    const assistida = _assistidasList.find(a => a.id === assistidaId);

    if (assistida) {

        assistida.lat = newLat;

        assistida.lng = newLng;

    }



    // Atualizar em allTargets

    const allTarget = _allTargets.find(a => a.id === assistidaId);

    if (allTarget) {

        allTarget.lat = newLat;

        allTarget.lng = newLng;

    }



    // Atualizar na fila atual

    const queueTarget = _targetQueue.find(a => a.id === assistidaId);

    if (queueTarget) {

        queueTarget.lat = newLat;

        queueTarget.lng = newLng;

    }



    // Salvar estado atualizado

    savePatrolState();

    if (assistidaId === _currentTargetId) {
        proximityMap.delete(assistidaId);

        const currentTarget =
            _assistidasList.find(a => a.id === assistidaId) ||
            _targetQueue.find(a => a.id === assistidaId) ||
            _allTargets.find(a => a.id === assistidaId);

        // Push updated coordinates to native geofence + overlay
        if (isNativePatrolBridgeAvailable()) {
            void setNativeCurrentTarget({
                id: assistidaId,
                name: currentTarget?.nome || 'Assistida',
                lat: newLat,
                lng: newLng,
                radiusMeters: getCheckinRadiusM(),
            }).catch(() => undefined);
            void updateNativeVisitOverlay(
                'patrulha',
                currentTarget?.nome || 'Assistida',
                0,
                newLat,
                newLng
            ).catch(() => undefined);
        }

        if (currentTarget && typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('patrol-navigate-to', {
                detail: {
                    target: currentTarget,
                    cycleNumber: _cycleNumber,
                    visited: _visitedIds.size,
                    total: _targetQueue.length,
                    totalAll: _totalAssistidas,
                }
            }));
        }

        if (currentLat !== null && currentLng !== null) {
            if (currentTarget) {
                const dist = haversineMeters(currentLat, currentLng, currentTarget.lat, currentTarget.lng);
                if (dist <= getCheckinRadiusM()) {
                    proximityMap.set(assistidaId, {
                        assistidaId,
                        enteredAt: Date.now(),
                        checkedIn: false,
                        approachTriggered: false,
                        exitTriggered: false,
                    });
                }
            }

            checkProximity(currentLat, currentLng, _adminId, _cidadeId);
            void processDwellCheckins(currentLat, currentLng, _adminId, _cidadeId);
        }
    }



    console.log(`[patrolService] 📍 Localização atualizada para assistida ${assistidaId}: ${newLat}, ${newLng}`);

}

function subscribeCurrentTargetLocationRealtime(): void {
    if (assistidaLocationChannel) {
        supabase.removeChannel(assistidaLocationChannel);
        assistidaLocationChannel = null;
    }

    if (!_currentTargetId || !_adminId) return;

    assistidaLocationChannel = supabase
        .channel(`assistida_location_${_adminId}_${_currentTargetId}`)
        .on(
            'postgres_changes',
            {
                event: 'UPDATE',
                schema: 'public',
                table: 'assistidas',
                filter: `id=eq.${_currentTargetId}`
            },
            (payload: any) => {
                const row = payload?.new;
                if (!row || row.id !== _currentTargetId) return;

                const now = new Date();
                const tempUntil = row.temp_location_until ? new Date(row.temp_location_until) : null;
                const hasValidTemp =
                    tempUntil &&
                    tempUntil > now &&
                    Number.isFinite(Number(row.temp_latitude)) &&
                    Number.isFinite(Number(row.temp_longitude));

                const lat = hasValidTemp
                    ? Number(row.temp_latitude)
                    : Number(row.latitude_residencia ?? row.latitude);
                const lng = hasValidTemp
                    ? Number(row.temp_longitude)
                    : Number(row.longitude_residencia ?? row.longitude);
                if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

                updateAssistidaLocation(row.id, lat, lng);
            }
        )
        .subscribe();
}



/**

 * Re-consulta a localização atual da assistida no banco (temp_location vs fixa)

 * Garante que navegação e check-in usem coordenadas atualizadas

 */

async function refreshCurrentTargetLocation(): Promise<void> {

    if (!_currentTargetId) return;



    try {

        const { data } = await supabase

            .from('assistidas')

            .select('id, latitude_residencia, longitude_residencia, latitude, longitude, temp_latitude, temp_longitude, temp_location_until')

            .eq('id', _currentTargetId)

            .maybeSingle();



        if (!data) return;



        const now = new Date();

        const tempUntil = data.temp_location_until ? new Date(data.temp_location_until) : null;

        const useTemp =
            tempUntil &&
            tempUntil > now &&
            Number.isFinite(Number(data.temp_latitude)) &&
            Number.isFinite(Number(data.temp_longitude));



        const newLat = useTemp
            ? data.temp_latitude
            : (data.latitude_residencia ?? data.latitude);

        const newLng = useTemp
            ? data.temp_longitude
            : (data.longitude_residencia ?? data.longitude);



        if (newLat != null && newLng != null) {

            updateAssistidaLocation(_currentTargetId, newLat, newLng);

        }

    } catch (err) {

        console.warn('[patrolService] Erro ao atualizar localização da assistida:', err);

    }

}



export interface ProximityInfo {

    assistidaId: string;

    enteredAt: number;

    elapsedMs: number;

    requiredMs: number;

    remainingMs: number;

    checkedIn: boolean;

}



export function getProximityInfo(): ProximityInfo[] {

    const now = Date.now();

    return Array.from(proximityMap.entries()).map(([id, entry]) => {

        const a = _assistidasList.find(x => x.id === id);

        const dwellRequired = _scheduledVisitId ? _dwellTimeMs : getDwellTimeMs(a?.nivelRisco);

        return {

            assistidaId: id,

            enteredAt: entry.enteredAt,

            elapsedMs: now - entry.enteredAt,

            requiredMs: dwellRequired,

            remainingMs: Math.max(0, dwellRequired - (now - entry.enteredAt)),

            checkedIn: entry.checkedIn,

        };

    });

}





// ── Buscar assistidas ocupadas por OUTROS operadores ────────────────────



async function getOccupiedAssistidaIds(myAdminId: string): Promise<Set<string>> {

    try {

        const { data } = await supabase

            .from('admin_locations')

            .select('current_target_assistida_id')

            .neq('admin_id', myAdminId)

            .eq('is_patrolling', true)

            .not('current_target_assistida_id', 'is', null);

        const occupied = new Set<string>();

        (data || []).forEach(d => {

            if (d.current_target_assistida_id) occupied.add(d.current_target_assistida_id);

        });

        return occupied;

    } catch {

        return new Set();

    }

}



// ── Selecionar próximo alvo ─────────────────────────────────────────────



async function getNearestTargetByRoute(

    originLat: number, originLng: number, targets: AssistidaTarget[]

): Promise<AssistidaTarget> {

    if (targets.length === 1) return targets[0];



    const getNearestHaversine = () => {

        let nearest = targets[0];

        let nearestDist = haversineMeters(originLat, originLng, nearest.lat, nearest.lng);

        for (let i = 1; i < targets.length; i++) {

            const d = haversineMeters(originLat, originLng, targets[i].lat, targets[i].lng);

            if (d < nearestDist) {

                nearest = targets[i];

                nearestDist = d;

            }

        }

        return nearest;

    };



    const sortedTargets = [...targets].sort((a, b) =>

        haversineMeters(originLat, originLng, a.lat, a.lng) -

        haversineMeters(originLat, originLng, b.lat, b.lng)

    );

    const topCandidates = sortedTargets.slice(0, 15);



    try {

        const coords = [`${originLng},${originLat}`, ...topCandidates.map(t => `${t.lng},${t.lat}`)].join(';');

        const osrmEndpoints = [

            'https://router.project-osrm.org',

            'https://routing.openstreetmap.de/routed-car'

        ];



        let data = null;

        for (const endpoint of osrmEndpoints) {

            try {

                const controller = new AbortController();

                const timeoutId = setTimeout(() => controller.abort(), 2500);

                const res = await fetch(`${endpoint}/table/v1/driving/${coords}?sources=0`, { signal: controller.signal });

                clearTimeout(timeoutId);

                if (res.ok) {

                    data = await res.json();

                    break;

                }

            } catch (err) {

                // Ignore and try next

            }

        }



        if (data && data.durations && data.durations[0]) {

            const durations = data.durations[0].slice(1);

            let minDuration = Infinity;

            let bestIndex = 0;

            for (let i = 0; i < durations.length; i++) {

                if (durations[i] !== null && durations[i] < minDuration) {

                    minDuration = durations[i];

                    bestIndex = i;

                }

            }

            if (minDuration !== Infinity) {

                return topCandidates[bestIndex];

            }

        }

    } catch (err) {

        console.warn('[patrolService] Failed to fetch OSRM table, falling back to Haversine');

    }



    return getNearestHaversine();

}



async function pickNextTarget(): Promise<AssistidaTarget | null> {

    // Só bloqueia assistida que outro operador está ATIVAMENTE navegando agora

    const occupied = await getOccupiedAssistidaIds(_adminId);



    // Filtrar: não visitada neste ciclo + não sendo atendida por outro neste instante

    let unvisited = _targetQueue.filter(t => !_visitedIds.has(t.id) && !occupied.has(t.id));



    // Verificar se tem alguma apenas "ocupada momentaneamente"

    if (unvisited.length === 0) {

        const onlyOccupied = _targetQueue.filter(t => !_visitedIds.has(t.id) && occupied.has(t.id));

        if (onlyOccupied.length > 0) {

            console.log(`[patrolService] ⏳ ${onlyOccupied.length} assistidas ocupadas momentaneamente. Tentando em 15s...`);

            setTimeout(() => { if (watchId !== null) advanceToNextTarget(); }, 15000);

            return null;

        }



        // ── Ciclo atual completo ──

        console.log(`[patrolService] 🎉 Ciclo ${_cycleNumber} completo! ${_visitedIds.size} assistidas visitadas.`);



        // Adicionar visitadas do ciclo ao registro global

        _visitedIds.forEach(id => _globalVisitedIds.add(id));



        // Emitir evento de ciclo completo

        if (typeof window !== 'undefined') {

            window.dispatchEvent(new CustomEvent('patrol-cycle-complete', {

                detail: { cycleNumber: _cycleNumber, totalVisited: _visitedIds.size }

            }));

        }



        // Próximo ciclo: buscar assistidas ainda não visitadas globalmente

        _cycleNumber++;

        _visitedIds.clear();

        patrolCompletedTargets.clear(); // Resetar contador de progresso para o novo ciclo

        proximityMap.clear(); // Limpar mapa de proximidade para reconhecer entrada no raio das novas assistidas



        let remaining = _allTargets.filter(t => !_globalVisitedIds.has(t.id));



        if (remaining.length === 0) {

            // Todas foram visitadas globalmente → reiniciar do zero

            console.log(`[patrolService] 🔄 Todas as ${_totalAssistidas} assistidas visitadas. Reiniciando ciclos.`);

            _globalVisitedIds.clear();

            remaining = shuffleArray(_allTargets);

        } else {

            remaining = shuffleArray(remaining);

        }



        // Novo ciclo sempre inclui todas as assistidas ainda pendentes

        _targetQueue = [...remaining];

        _totalAssistidas = _allTargets.length;

        patrolTotalTargets = _allTargets.length;



        savePatrolState();



        unvisited = _targetQueue.filter(t => !occupied.has(t.id));

        if (unvisited.length === 0) {

            setTimeout(() => { if (watchId !== null) advanceToNextTarget(); }, 15000);

            return null;

        }

    }



    // Regra do ciclo:
    // 1ª assistida: aleatória
    // 2ª+ assistida: mais próxima da posição atual do operador
    if (_visitedIds.size === 0) {
        const randomIndex = Math.floor(Math.random() * unvisited.length);
        return unvisited[randomIndex];
    }

    if (currentLat !== null && currentLng !== null) {
        return await getNearestTargetByRoute(currentLat, currentLng, unvisited);
    }

    return unvisited[0];

}



// ── Avançar para próximo alvo (pública) ─────────────────────────────────



export async function advanceToNextTarget(): Promise<AssistidaTarget | null> {

    const next = await pickNextTarget();

    if (!next) {
        setNavigationState('IDLE');
        void clearNativeCurrentTarget();
        void stopNativeVisitOverlay().catch(() => undefined);
        return null;
    }



    _currentTargetId = next.id;

    // Adquirir lock da assistida (anti-sobreposição)
    const lockAcquired = await acquireAssistidaLock(next.id, _adminId);
    if (!lockAcquired) {
        console.warn(`[patrolService] ⚠️ Lock não adquirido para ${next.nome || next.id}, tentando próxima...`);
        _currentTargetId = null;
        // Tentar outra assistida após breve delay
        setTimeout(() => { if (watchId !== null) advanceToNextTarget(); }, 3000);
        return null;
    }

    // Atualizar fila dinâmica: marcar como em_atendimento
    updateFilaItemStatus(next.id, 'em_atendimento');
    syncFilaToDb();

    // Atualizar no banco (para outros operadores verem)

    supabase.from('admin_locations')

        .update({ current_target_assistida_id: next.id })

        .eq('admin_id', _adminId)

        .then(() => { /* fire and forget */ });



    // Atualizar lista monitorada para geofencing (apenas o alvo atual)

    _assistidasList = [next];
    setNavigationState('ROUTE_SELECTED');
    // Nativo é autoridade: JS não define target (evita race condition)
    // void setNativeCurrentTarget({ id: next.id, name: next.nome || 'Assistida', lat: next.lat, lng: next.lng, radiusMeters: getCheckinRadiusM() });

    subscribeCurrentTargetLocationRealtime();

    // Atualizar balloon flutuante para modo deslocamento com nome do alvo
    void updateNativeVisitOverlay('patrulha', next.nome || 'Assistida', 0, next.lat, next.lng).catch(() => undefined);

    // Re-consultar localização mais atual do DB (temp vs fixa)

    await refreshCurrentTargetLocation();



    // Persistir estado

    savePatrolState();

    syncPatrolProgress();



    // Emitir evento para a UI atualizar estado visual

    if (typeof window !== 'undefined') {

        window.dispatchEvent(new CustomEvent('patrol-navigate-to', {

            detail: {

                target: next,

                cycleNumber: _cycleNumber,

                visited: _visitedIds.size,

                total: _targetQueue.length,

                totalAll: _totalAssistidas,

            }

        }));

    }
    setNavigationState('NAVIGATING');

    // Navegação é responsabilidade exclusiva do nativo (goToNextAssistida)
    // JS NÃO abre Maps — apenas sincroniza estado para UI
    // void openNativeNavigation('google', next.lat, next.lng).catch(() => undefined);



    console.log(`[patrolService] 🗺️ Ciclo ${_cycleNumber}: Navegando para ${next.nome || next.id} (${_visitedIds.size + 1}/${_targetQueue.length})`);



    // Se operador já está no raio do novo alvo → criar entry de proximidade imediatamente

    // (importante quando assistidas estão no mesmo local)

    if (currentLat !== null && currentLng !== null) {

        const updatedTarget = _assistidasList.find(a => a.id === next.id) || next;

        const dist = haversineMeters(currentLat, currentLng, updatedTarget.lat, updatedTarget.lng);

        if (dist <= getCheckinRadiusM() && !proximityMap.has(next.id)) {

            proximityMap.set(next.id, { assistidaId: next.id, enteredAt: Date.now(), checkedIn: false, approachTriggered: false, exitTriggered: false });

            console.log(`[patrolService] 📍 Operador já no raio do novo alvo ${next.nome || next.id} (${dist.toFixed(0)}m) - iniciando dwell timer`);

        }

    }



    return next;

}



/**

 * Constrói rota ordenada: 1ª aleatória (já embaralhada), 2ª+ pela distância mais próxima da anterior.

 * Nearest-neighbor greedy para gerar a rota completa do Maps.

 */

export function buildOrderedRoute(targets: AssistidaTarget[]): AssistidaTarget[] {

    if (targets.length <= 1) return [...targets];



    const ordered: AssistidaTarget[] = [];

    const remaining = [...targets];



    // 1ª assistida: aleatória (já vem embaralhada do shuffleArray)

    ordered.push(remaining.shift()!);



    // 2ª em diante: mais próxima da última adicionada

    while (remaining.length > 0) {

        const last = ordered[ordered.length - 1];

        let nearestIdx = 0;

        let nearestDist = Infinity;

        for (let i = 0; i < remaining.length; i++) {

            const d = haversineMeters(last.lat, last.lng, remaining[i].lat, remaining[i].lng);

            if (d < nearestDist) {

                nearestDist = d;

                nearestIdx = i;

            }

        }

        ordered.push(remaining.splice(nearestIdx, 1)[0]);

    }



    return ordered;

}



// ── Navegação Google Maps (destino único) ─────────────────



let _mapsRouteOpened = false;



/**

 * Abre Google Maps com apenas 1 destino (o primeiro alvo da lista).

 * NUNCA usar waypoints — o sistema abre 1 destino por vez.

 */

export function openGoogleMapsFullRoute(targets: AssistidaTarget[]) {

    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    if (!targets || targets.length === 0) return;



    _mapsRouteOpened = true;



    // Sempre apenas o PRIMEIRO alvo como destino único

    const destination = targets[0];



    const mapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${destination.lat},${destination.lng}&travelmode=driving`;



    // Abrir via anchor tag (não mata o PWA)

    const link = document.createElement('a');

    link.href = mapsUrl;

    link.target = '_blank';

    link.rel = 'noopener';

    link.style.display = 'none';

    document.body.appendChild(link);

    link.click();

    setTimeout(() => { if (link.parentNode) document.body.removeChild(link); }, 100);



    console.log(`[patrolService] 🗺️ Maps aberto com rota completa: ${targets.length} paradas`);

}



/** Confirmação de check-in: vibração + notificação local com link Maps (custo zero) */

function playCheckinSound() {

    // 1. Vibração - funciona em background no Android

    try {

        if (navigator.vibrate) {

            navigator.vibrate([200, 100, 200, 100, 300]);

        }

    } catch { /* */ }



    // 2. Construir URL do Maps com próximo destino único (para clique na notificação)

    const remaining = _targetQueue.filter(t => !_visitedIds.has(t.id));

    const ordered = buildOrderedRoute(remaining);
    const nextAssistidaName = ordered[0]?.nome || 'Assistida';

    let mapsUrl = '/dashboard'; // fallback se não houver mais alvos

    if (ordered.length > 0) {

        // Sempre apenas 1 destino — sem waypoints

        const dest = ordered[0];

        mapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${dest.lat},${dest.lng}&travelmode=driving`;

    }



    // 3. Notificação LOCAL via Service Worker (custo zero, sem Firebase)

    // Ao tocar → firebase-push-handler.js detecta URL do Maps → abre Maps direto

    try {

        navigator.serviceWorker?.ready?.then(reg => {

            const body = ordered.length > 0

                ? `Próxima assistida: ${nextAssistidaName} (${ordered.length} restantes)`

                : `🎉 Ciclo completo! Todas assistidas visitadas.`;

            reg.showNotification('✅ Check-in realizado', {

                body,

                icon: '/pwa-192x192.png',

                badge: '/pwa-192x192.png',

                tag: 'patrol-checkin-done',

                silent: false,

                vibrate: [200, 100, 200, 100, 300],

                data: { deepLink: mapsUrl },

            } as NotificationOptions);

        });

    } catch { /* */ }



    // 4. Som (funciona apenas em foreground)

    try {

        const audio = new Audio('/notification.mp3');

        audio.volume = 1.0;

        audio.play().catch(() => { /* */ });

    } catch { /* */ }

}



/** Retorna se a rota no Maps já foi aberta */

export function isMapsRouteOpened(): boolean {

    return _mapsRouteOpened;

}



/** Reseta o flag de rota aberta (para novo ciclo) */

export function resetMapsRouteOpened(): void {

    _mapsRouteOpened = false;

}



// ── Geo Watch e Interval ────────────────────────────────────────────────



// Handler para visibilitychange (app volta do background / Google Maps)

let _visibilityHandler: (() => void) | null = null;

function processLocationUpdate(
    adminId: string,
    cidadeId: string | undefined,
    adminName: string,
    latitude: number,
    longitude: number,
    heading: number | null | undefined,
    speed: number | null | undefined,
    timestamp: number
) {
    currentLat = latitude;
    currentLng = longitude;
    _lastGpsSpeed = speed ?? null;
    _lastGpsHeading = heading ?? null;
    if (heading !== null && heading !== undefined && heading >= 0) {
        const now = Date.now();
        _headingHistory.push({ heading, timestamp: now });
        _headingHistory = _headingHistory.filter(h => now - h.timestamp <= HEADING_HISTORY_WINDOW_MS);
    }
    checkProximity(latitude, longitude, adminId, cidadeId);
    if (!_broadcastChannel) {
        _broadcastChannel = supabase.channel('viaturas_realtime');
        _broadcastChannel.subscribe();
    }
    _broadcastChannel.send({
        type: 'broadcast',
        event: 'location_update',
        payload: {
            admin_id: adminId,
            operator_id: adminId,
            cidade_id: cidadeId ?? null,
            nome: adminName,
            lat: latitude,
            lng: longitude,
            latitude,
            longitude,
            direcao: heading || 0,
            velocidade: (speed || 0) * 3.6,
            status: _scheduledVisitId ? 'visita' : 'patrulha',
            timestamp
        }
    });
    updateViaturaPosition(
        adminId,
        adminName,
        latitude,
        longitude,
        (speed || 0) * 3.6,
        heading || 0,
        _scheduledVisitId ? 'visita' : 'patrulha',
        timestamp
    );
    _locationBuffer.push({
        lat: latitude,
        lng: longitude,
        bearing: heading || undefined,
        speed: speed || undefined,
        timestamp
    });
}



function _startGeoWatchAndInterval(adminId: string, cidadeId: string | undefined, adminName: string) {

    if (!patrolChannel) {

        patrolChannel = supabase.channel(`patrol_status_${adminId}`)

            .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'admin_locations', filter: `admin_id=eq.${adminId}` }, (payload) => {

                if (payload.new && payload.new.is_patrolling === false) {

                    stopPatrolTracking(adminId, true);

                    if (typeof window !== 'undefined') {

                        window.dispatchEvent(new Event('patrol-stopped-externally'));

                    }

                }

            })

            .subscribe();

    }



    // Listener para quando o app volta do background (ex: Google Maps)

    // Força checagem imediata de proximidade e dwell time

    if (_visibilityHandler) {

        document.removeEventListener('visibilitychange', _visibilityHandler);

    }

    _visibilityHandler = () => {

        if (document.visibilityState === 'visible' && watchId !== null) {
            // Sync JS state with native TrackingManager first (may have advanced while suspended)
            void syncWithNativeState().then(() => {
                void (async () => {
                    try {
                        const { data } = await supabase
                            .from('admin_locations')
                            .select('is_patrolling')
                            .eq('admin_id', adminId)
                            .maybeSingle();
                        if (data?.is_patrolling === false) {
                            await stopPatrolTracking(adminId, true);
                            if (typeof window !== 'undefined') {
                                window.dispatchEvent(new Event('patrol-stopped-externally'));
                            }
                            return;
                        }
                    } catch (_err) {
                        void _err;
                    }
                })();

            console.log('[patrolService] 📱 App voltou ao foreground - forçando checagem de proximidade');



            // Re-consultar localização da assistida no DB (pode ter mudado enquanto em background)

            refreshCurrentTargetLocation();



            // Forçar obtenção de posição atual imediatamente

            navigator.geolocation.getCurrentPosition(

                (pos) => {

                    const { latitude, longitude } = pos.coords;

                    currentLat = latitude;

                    currentLng = longitude;



                    // IMPORTANTE: processar dwell PRIMEIRO (timestamp-based, não depende de GPS)

                    // Depois checkProximity (que pode deletar entries por GPS drift)

                    processDwellCheckins(latitude, longitude, adminId, cidadeId);

                    checkProximity(latitude, longitude, adminId, cidadeId);



                    console.log(`[patrolService] 📍 Posição atualizada após background: ${latitude.toFixed(6)}, ${longitude.toFixed(6)}`);

                },

                (err) => {

                    console.warn('[patrolService] Erro ao obter posição após voltar do background:', err);

                    // Usar última posição conhecida como fallback

                    if (currentLat !== null && currentLng !== null) {

                        processDwellCheckins(currentLat, currentLng, adminId, cidadeId);

                        checkProximity(currentLat, currentLng, adminId, cidadeId);

                    }

                },

                { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 }

            );

            }); // end syncWithNativeState().then()
        }

    };

    document.addEventListener('visibilitychange', _visibilityHandler);



    const startWebWatch = () => {
        watchId = navigator.geolocation.watchPosition(
            async (pos) => {
                const { latitude, longitude, heading, speed } = pos.coords;
                processLocationUpdate(
                    adminId,
                    cidadeId,
                    adminName,
                    latitude,
                    longitude,
                    heading,
                    speed,
                    pos.timestamp
                );
            },
            (err) => {
                console.error('Patrol watch error:', err);
                if (err && err.code !== 1) {
                    setTimeout(() => {
                        if (watchId === null) {
                            _startGeoWatchAndInterval(_adminId, _cidadeId, _adminName);
                        }
                    }, 5000);
                }
            },
            { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
        );
    };

    if (isNativePatrolBridgeAvailable()) {
        removeNativeLocationListener?.();
        removeNativeGeofenceListener?.();
        removeNativeLocationListener = addNativeLocationListener((event) => {
            if (typeof event?.latitude !== 'number' || typeof event?.longitude !== 'number') return;
            processLocationUpdate(
                adminId,
                cidadeId,
                adminName,
                event.latitude,
                event.longitude,
                event.heading,
                event.speed,
                event.timestamp || Date.now()
            );
        });
        removeNativeGeofenceListener = addNativeGeofenceListener((event) => {
            const targetId = event?.targetId;
            if (!targetId || !_currentTargetId || targetId !== _currentTargetId || _visitedIds.has(targetId)) return;
            const target = _assistidasList.find(a => a.id === targetId);
            if (!target) return;
            const enteredAt = event?.timestamp || Date.now();
            const existing = proximityMap.get(targetId);
            if (!existing) {
                proximityMap.set(targetId, {
                    assistidaId: targetId,
                    enteredAt,
                    checkedIn: false,
                    approachTriggered: true,
                    exitTriggered: false
                });
                setNavigationState('ARRIVED');
                setNavigationState('VISIT_RUNNING');
                const dwellRequired = _scheduledVisitId ? _dwellTimeMs : getDwellTimeMs(target.nivelRisco);
                void startNativeVisitOverlay(
                    getOverlayMode(),
                    getOverlayTitle(target),
                    Math.ceil(dwellRequired / 1000),
                    target.lat,
                    target.lng
                ).catch(() => undefined);
            }
            if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('patrol-in-range', { detail: { assistidaId: targetId } }));
            }
            const latToCheck = currentLat ?? target.lat;
            const lngToCheck = currentLng ?? target.lng;
            void processDwellCheckins(latToCheck, lngToCheck, adminId, cidadeId);
            syncPatrolProgress();
        });
        removeNativeTimerListener = addNativeTimerFinishedListener(() => {
            // Nativo é autoridade única: já fez check-in + goToNextAssistida.
            // JS apenas sincroniza estado para UI — NÃO processa check-in nem navega.
            void (async () => {
                try {
                    console.log('[patrolService] ⏱ timerFinished: sincronizando com estado nativo');
                    await syncWithNativeState();
                } catch (e) {
                    console.warn('[patrolService] ⏱ timerFinished: erro ao sincronizar', e);
                }
            })();
        });
        // Listen for background status changes from native service
        const removeStatusListener = addNativeStatusChangeListener((event) => {
            if (event.status === 'EM_DESLOCAMENTO' && event.targetId) {
                // Native service advanced to next target — sync JS state
                _currentTargetId = event.targetId;
                const target = _targetQueue.find(t => t.id === event.targetId);
                if (target) {
                    _assistidasList = [target];
                    subscribeCurrentTargetLocationRealtime();
                    setNavigationState('NAVIGATING');
                }
                // Clear JS proximity map for the previous target
                proximityMap.clear();
                savePatrolState();
                if (typeof window !== 'undefined') {
                    window.dispatchEvent(new CustomEvent('patrol-target-changed', {
                        detail: { targetId: event.targetId, targetName: event.targetName, targetLat: event.targetLat, targetLng: event.targetLng }
                    }));
                }
            }
        });
        removeNativeStatusListener = removeStatusListener;
        void startNativePatrolTracking()
            .then(async () => {
                watchId = NATIVE_WATCH_SENTINEL;
                // Configurar API de check-in nativo (independente de WebView)
                try {
                    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
                    const checkinApiKey = import.meta.env.VITE_NATIVE_CHECKIN_KEY as string | undefined;
                    if (supabaseUrl && checkinApiKey) {
                        await configureNativeCheckinApi(
                            `${supabaseUrl}/functions/v1/native-checkin`,
                            checkinApiKey,
                            adminId,
                            cidadeId ?? undefined
                        );
                    }
                } catch { /* non-blocking */ }
            })
            .catch(() => {
                removeNativeLocationListener?.();
                removeNativeLocationListener = null;
                removeNativeGeofenceListener?.();
                removeNativeGeofenceListener = null;
                removeNativeTimerListener?.();
                removeNativeTimerListener = null;
                removeNativeStatusListener?.();
                removeNativeStatusListener = null;
                startWebWatch();
            });
    } else {
        startWebWatch();
    }



    checkInterval = setInterval(() => {
        const now = Date.now();

        if (cidadeId && now - _lastPatrolConfigSyncAt >= PATROL_CONFIG_REFRESH_INTERVAL_MS) {
            _lastPatrolConfigSyncAt = now;
            void loadPatrolConfig(cidadeId);
        }

        if (currentLat !== null && currentLng !== null) {

            // checkProximity PRIMEIRO: cria entry para novo alvo se operador já está no raio

            checkProximity(currentLat, currentLng, adminId, cidadeId);

            // processDwellCheckins: verifica se dwell time foi atingido

            processDwellCheckins(currentLat, currentLng, adminId, cidadeId);

        }

        // 3. FLUSH DO BUFFER (A cada 30 segundos)
        const canFlushByTime = now - _lastFlushAt >= BATCH_FLUSH_INTERVAL_MS;
        const canFlushByDistanceInterval = now - _lastColdPersistAt >= COLD_FLOW_MIN_INTERVAL_MS;
        if (_locationBuffer.length > 0) {
            const lastPos = _locationBuffer[_locationBuffer.length - 1];
            const movedEnough =
                lastSentLat === null
                || lastSentLng === null
                || haversineMeters(lastSentLat, lastSentLng, lastPos.lat, lastPos.lng) >= COLD_FLOW_MIN_DISTANCE_M;
            const shouldFlush = canFlushByTime || (canFlushByDistanceInterval && movedEnough);
            if (shouldFlush) {
                _lastFlushAt = now;
                _lastColdPersistAt = now;

                supabase.from('admin_locations').upsert({
                    admin_id: adminId,
                    cidade_id: cidadeId,
                    nome: adminName,
                    latitude: lastPos.lat,
                    longitude: lastPos.lng,
                    is_patrolling: true,
                    ultima_atualizacao: new Date().toISOString()
                }, { onConflict: 'admin_id' }).then();

                lastSentLat = lastPos.lat;
                lastSentLng = lastPos.lng;
                _locationBuffer = [];
            }
        }

        const currentTarget = _currentTargetId ? _assistidasList.find(a => a.id === _currentTargetId) : null;
        if (currentTarget) {
            const currentEntry = proximityMap.get(currentTarget.id);
            if (currentEntry && !currentEntry.checkedIn) {
                // Modo atendimento — NÃO atualizar overlay com remainingSeconds
                // O timer nativo do VisitOverlayService já está rodando independente.
                // Enviar remainingSeconds aqui reseta/interfere com o timer nativo.
            } else if (!currentEntry) {
                // Modo deslocamento — manter balloon visível com info do alvo
                void updateNativeVisitOverlay(
                    'patrulha',
                    getOverlayTitle(currentTarget),
                    0,
                    currentTarget.lat,
                    currentTarget.lng
                ).catch(() => undefined);
            }
        }

        syncPatrolProgress();

        // Refresh contínuo do alvo atual para refletir mudança de localização temporária/fixa sem atraso
        refreshCurrentTargetLocation();

    }, 5000);

}



// ── Iniciar patrulha (nova interface: uma por vez) ──────────────────────



export async function startPatrolTracking(

    adminId: string,

    cidadeId: string | undefined,

    adminName: string,

    targetCount: number = 0,

    options: PatrolOptions & { initialLat?: number; initialLng?: number; targets?: AssistidaTarget[] } = {}

) {

    if (watchId !== null) return;

    // Pre-check overlay permission on native (required for floating badge)
    if (isNativePatrolBridgeAvailable()) {
        try {
            const overlayGranted = await canDrawNativeOverlay();
            if (!overlayGranted) {
                console.warn('[patrolService] ⚠️ Overlay permission not granted — requesting');
                await openNativeOverlayPermissionSettings();
                // Wait briefly for user to grant, then re-check
                await new Promise(r => setTimeout(r, 1500));
                const recheckGranted = await canDrawNativeOverlay();
                if (!recheckGranted) {
                    console.warn('[patrolService] ⚠️ Overlay permission still not granted — patrol will start but badge may not appear');
                }
            }
        } catch { /* non-blocking */ }
    }

    if (cidadeId) {
        await loadPatrolConfig(cidadeId);
        _lastPatrolConfigSyncAt = Date.now();
    }



    _adminId = adminId;

    _cidadeId = cidadeId;

    _adminName = adminName;

    _dwellTimeMs = options.dwellTimeMs || DEFAULT_DWELL_TIME_BAIXO;

    _scheduledVisitId = options.scheduledVisitId || null;
    _navigationState = 'IDLE';



    // Compatibilidade

    patrolTotalTargets = targetCount;

    patrolCompletedTargets.clear();

    currentSessionOptions = { dwellTimeMs: _dwellTimeMs, scheduledVisitId: _scheduledVisitId };



    // ── Nova lógica: cada patrulha recebe todas as assistidas ──

    if (options.targets && options.targets.length > 0) {

        const myTargets = [...options.targets];



        // Guardar lista completa atribuída a este operador

        _allTargets = shuffleArray(myTargets);

        _totalAssistidas = _allTargets.length;

        patrolTotalTargets = _totalAssistidas;



        // Primeiro ciclo inicia com todas as assistidas atribuídas

        _targetQueue = [..._allTargets];

        // Enviar lista completa de alvos para o lado nativo (background processing)
        void setNativeRouteTargets(_allTargets.map(t => ({
            id: t.id, lat: t.lat, lng: t.lng,
            mode: 'patrulha', name: t.nome || 'Assistida',
            cidade_id: cidadeId ?? undefined
        })), _dwellTimeMs).catch(() => undefined);

    }



    _visitedIds.clear();

    _globalVisitedIds.clear();

    _currentTargetId = null;

    _cycleNumber = 1;



    const initLat = options.initialLat || 0;

    const initLng = options.initialLng || 0;



    await supabase.from('admin_locations').upsert({

        admin_id: adminId,

        cidade_id: cidadeId,

        nome: adminName,

        latitude: initLat,

        longitude: initLng,

        is_patrolling: true,

        current_target_assistida_id: null,

    }, { onConflict: 'admin_id' });



    savePatrolState();

    // Buscar rota ativa para sincronizar fila dinâmica
    const { data: rotaAtiva } = await supabase
        .from('rotas_ronda')
        .select('id')
        .eq('admin_id', adminId)
        .eq('status', 'ativa')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
    if (rotaAtiva) {
        _currentRotaId = rotaAtiva.id;
        syncFilaToDb(); // Sincronizar fila inicial
    }

    _startGeoWatchAndInterval(adminId, cidadeId, adminName);

    // Iniciar balloon flutuante persistente (estilo Zoom PiP) - fica sobre todos os apps
    void startNativeVisitOverlay('patrulha', 'Iniciando patrulha...', 0).catch(() => undefined);

    // Selecionar primeiro alvo automaticamente

    if (_targetQueue.length > 0) {

        await advanceToNextTarget();

    }

}



// ── Restaurar patrulha ──────────────────────────────────────────────────



export async function resumePatrolIfActive(adminId?: string): Promise<boolean> {

    if (watchId !== null) return true;



    const saved = await loadPatrolStateAsync(adminId);

    if (!saved) return false;



    const { data } = await supabase

        .from('admin_locations')

        .select('is_patrolling')

        .eq('admin_id', saved.adminId)

        .maybeSingle();



    if (!data?.is_patrolling) {

        clearPatrolState();

        return false;

    }



    // Restaurar estado

    _adminId = saved.adminId;

    _cidadeId = saved.cidadeId;

    _adminName = saved.adminName;

    _allTargets = saved.allTargets || saved.targetQueue || [];

    _targetQueue = saved.targetQueue || [];

    _visitedIds = new Set(saved.visitedIds || []);

    _globalVisitedIds = new Set(saved.globalVisitedIds || saved.visitedIds || []);

    _currentTargetId = saved.currentTargetId;
    const restoredState = saved.navigationState;
    if (
        restoredState === 'IDLE'
        || restoredState === 'ROUTE_SELECTED'
        || restoredState === 'NAVIGATING'
        || restoredState === 'ARRIVED'
        || restoredState === 'VISIT_RUNNING'
        || restoredState === 'VISIT_FINISHED'
    ) {
        _navigationState = restoredState;
    } else {
        _navigationState = _currentTargetId ? 'NAVIGATING' : 'IDLE';
    }

    _cycleNumber = saved.cycleNumber || 1;

    _totalAssistidas = saved.totalAssistidas || _allTargets.length;

    _dwellTimeMs = saved.dwellTimeMs || DEFAULT_DWELL_TIME_BAIXO;

    _scheduledVisitId = saved.scheduledVisitId || null;



    // Compatibilidade - usar _visitedIds já restaurado, não saved.visitedIds

    patrolTotalTargets = _targetQueue.length;

    patrolCompletedTargets = new Set(_visitedIds);

    currentSessionOptions = { dwellTimeMs: _dwellTimeMs, scheduledVisitId: _scheduledVisitId };



    // Atualizar lista monitorada para o alvo atual

    if (_currentTargetId) {

        const target = _targetQueue.find(t => t.id === _currentTargetId);

        if (target) {
            _assistidasList = [target];
            subscribeCurrentTargetLocationRealtime();
            setNavigationState(_navigationState === 'IDLE' ? 'NAVIGATING' : _navigationState);
        } else {
            _currentTargetId = null;
            _assistidasList = [];
            setNavigationState('IDLE');
        }
    } else {
        setNavigationState('IDLE');

    }



    proximityMap.clear();



    console.log(`[patrolService] ♻️ Restaurando: ${_visitedIds.size}/${_totalAssistidas} visitadas, ciclo ${_cycleNumber}`);

    if (saved.cidadeId) {
        await loadPatrolConfig(saved.cidadeId);
        _lastPatrolConfigSyncAt = Date.now();
    }

    _startGeoWatchAndInterval(saved.adminId, saved.cidadeId, saved.adminName);

    return true;

}



// ── Geofencing ──────────────────────────────────────────────────────────



function checkProximity(lat: number, lng: number, _admId: string, _cidId: string | undefined) {

    const now = Date.now();



    for (const a of _assistidasList) {

        // Ignorar se já visitada OU se NÃO é o alvo atual

        if (_visitedIds.has(a.id) || a.id !== _currentTargetId) continue;



        const dist = haversineMeters(lat, lng, a.lat, a.lng);

        const entry = proximityMap.get(a.id);



        // ── ZONA DE APROXIMAÇÃO (120m) ──────────────────────────────
        if (dist <= APPROACH_RADIUS_M && (!entry || !entry.approachTriggered)) {
            if (entry) {
                entry.approachTriggered = true;
            }
            // Pré-calcular rota da próxima assistida (fire and forget)
            void precalculateNextRoute(lat, lng);
            console.log(`[patrolService] 📡 Zona de aproximação (${dist.toFixed(0)}m): pré-calculando rota da próxima assistida`);
        }

        // ── ZONA DE CHECK-IN (30m) ──────────────────────────────────
        if (dist <= getCheckinRadiusM()) {

            if (!entry) {

                proximityMap.set(a.id, { assistidaId: a.id, enteredAt: now, checkedIn: false, approachTriggered: true, exitTriggered: false });
                setNavigationState('ARRIVED');
                setNavigationState('VISIT_RUNNING');
                const dwellRequired = _scheduledVisitId ? _dwellTimeMs : getDwellTimeMs(a.nivelRisco);
                void startNativeVisitOverlay(
                    getOverlayMode(),
                    getOverlayTitle(a),
                    Math.ceil(dwellRequired / 1000),
                    a.lat,
                    a.lng
                ).catch(() => undefined);

                // Emitir evento: operador chegou no raio da assistida → parar de piscar

                if (a.id === _currentTargetId && typeof window !== 'undefined') {

                    window.dispatchEvent(new CustomEvent('patrol-in-range', { detail: { assistidaId: a.id } }));

                }

                syncPatrolProgress();

            }

        } else if (dist > EXIT_RADIUS_M && entry && entry.checkedIn && !entry.exitTriggered) {

            // ── ZONA DE SAÍDA (50m) — ativa APÓS check-in ──────────
            entry.exitTriggered = true;
            entry.checkoutAt = now;

            // Registrar tempo de permanência final
            if (entry.checkinId) {
                const minutesSpent = Math.round((now - entry.enteredAt) / 60000);
                supabase.from('checkins_ronda').update({ tempo_permanencia_minutos: minutesSpent }).eq('id', entry.checkinId).then();
            }

            console.log(`[patrolService] 🚪 Zona de saída (${dist.toFixed(0)}m): checkout registrado para ${a.nome || a.id}`);

            // Usar rota pré-calculada e avançar
            if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('patrol-exit-zone', { detail: { assistidaId: a.id } }));
            }

            proximityMap.delete(a.id);

        } else if (dist > getCheckinRadiusM() && entry && !entry.checkedIn) {

            // Fora do raio de check-in sem ter completado — verificar dwell

            const dwellRequired = _scheduledVisitId ? _dwellTimeMs : getDwellTimeMs(a.nivelRisco);

            if (now - entry.enteredAt >= dwellRequired) {

                console.log(`[patrolService] ⚠️ GPS mostra fora do raio mas dwell time já atingido - mantendo entry para check-in`);

                return; // Não deletar - processDwellCheckins vai completar

            }

            proximityMap.delete(a.id);

        }

    }

}

// ── Pré-cálculo de rota da próxima assistida ────────────────────────────

async function precalculateNextRoute(fromLat: number, fromLng: number): Promise<void> {
    if (!_adminId) return;

    try {
        // Encontrar a próxima assistida sem atribuir
        const occupied = await getOccupiedAssistidaIds(_adminId);
        const unvisited = _targetQueue.filter(t => !_visitedIds.has(t.id) && !occupied.has(t.id) && t.id !== _currentTargetId);

        if (unvisited.length === 0) return;

        // Encontrar a mais próxima
        let nearest = unvisited[0];
        let nearestDist = haversineMeters(fromLat, fromLng, nearest.lat, nearest.lng);
        for (let i = 1; i < unvisited.length; i++) {
            const d = haversineMeters(fromLat, fromLng, unvisited[i].lat, unvisited[i].lng);
            if (d < nearestDist) {
                nearest = unvisited[i];
                nearestDist = d;
            }
        }

        // Calcular rota OSRM
        const osrmUrl = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_OSRM_SERVER_URL)
            ? import.meta.env.VITE_OSRM_SERVER_URL.trim()
            : 'https://router.project-osrm.org';

        const params = new URLSearchParams({
            overview: 'full',
            geometries: 'geojson',
            steps: 'true',
            continue_straight: 'true',
        });
        if (_lastGpsHeading !== null && Number.isFinite(_lastGpsHeading)) {
            params.set('bearings', `${Math.round(_lastGpsHeading)},45;0,360`);
        }
        const url = `${osrmUrl}/route/v1/driving/${fromLng},${fromLat};${nearest.lng},${nearest.lat}?${params.toString()}`;

        const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
        const data = await resp.json();

        if (data.routes && data.routes.length > 0) {
            const route = data.routes[0];
            const geometry = route.geometry.coordinates.map((c: number[]) => [c[1], c[0]] as [number, number]);

            await cachePreCalculatedRoute(_adminId, {
                geometry,
                steps: route.legs?.[0]?.steps || [],
                distanceMeters: route.distance || 0,
                durationSeconds: route.duration || 0,
                calculatedAt: Date.now(),
            });

            console.log(`[patrolService] 📦 Rota pré-calculada cacheada: ${nearest.nome || nearest.id} (${(route.distance / 1000).toFixed(1)}km)`);
        }
    } catch (err) {
        console.warn('[patrolService] Erro ao pré-calcular rota:', err);
    }
}



// ── Anti-falso check-in: validação ──────────────────────────────────────

function getHeadingVariance(): number {
    if (_headingHistory.length < 2) return 0;
    let minH = 360, maxH = 0;
    for (const h of _headingHistory) {
        if (h.heading < minH) minH = h.heading;
        if (h.heading > maxH) maxH = h.heading;
    }
    let variance = maxH - minH;
    if (variance > 180) variance = 360 - variance;
    return variance;
}

function isCheckinValid(): { valid: boolean; reason?: string } {
    // 1. Velocidade < 10 km/h
    const speedKmh = (_lastGpsSpeed || 0) * 3.6;
    if (speedKmh >= MAX_CHECKIN_SPEED_KMH) {
        console.warn(`[patrolService] ⚠️ Anti-falso: velocidade ${speedKmh.toFixed(1)} km/h >= ${MAX_CHECKIN_SPEED_KMH} km/h`);
        return { valid: false, reason: `Velocidade alta: ${speedKmh.toFixed(1)} km/h` };
    }

    // 2. Permanência (dwell time) — já validado por processDwellCheckins

    // 3. Mudança de direção pequena nos últimos 30s
    const headingVar = getHeadingVariance();
    if (headingVar > MAX_HEADING_VARIANCE_DEG) {
        console.warn(`[patrolService] ⚠️ Anti-falso: variância de direção ${headingVar.toFixed(0)}° > ${MAX_HEADING_VARIANCE_DEG}°`);
        return { valid: false, reason: `Direção instável: ${headingVar.toFixed(0)}°` };
    }

    return { valid: true };
}

// ── Lock de assistida ───────────────────────────────────────────────────

async function acquireAssistidaLock(assistidaId: string, adminId: string): Promise<boolean> {
    try {
        const { data, error } = await supabase.rpc('acquire_assistida_lock', {
            p_assistida_id: assistidaId,
            p_viatura_id: adminId,
            p_ttl_minutes: 10
        });
        if (error) {
            console.warn('[patrolService] Erro ao adquirir lock:', error.message);
            return false;
        }
        return data === true;
    } catch (err) {
        console.warn('[patrolService] Falha ao adquirir lock:', err);
        return false;
    }
}

async function releaseAssistidaLock(assistidaId: string, adminId: string): Promise<void> {
    try {
        await supabase.rpc('release_assistida_lock', {
            p_assistida_id: assistidaId,
            p_viatura_id: adminId
        });
    } catch (err) {
        console.warn('[patrolService] Falha ao liberar lock:', err);
    }
}

async function isAssistidaLocked(assistidaId: string, excludeAdminId?: string): Promise<boolean> {
    try {
        let query = supabase
            .from('assistida_lock')
            .select('viatura_id')
            .eq('assistida_id', assistidaId)
            .gt('expira_em', new Date().toISOString());

        if (excludeAdminId) {
            query = query.neq('viatura_id', excludeAdminId);
        }

        const { data } = await query.maybeSingle();
        return !!data;
    } catch {
        return false;
    }
}

async function processDwellCheckins(lat: number, lng: number, adminId: string, cidadeId: string | undefined, forceCheckin: boolean = false) {

    const now = Date.now();



    for (const [id, entry] of proximityMap.entries()) {

        if (entry.checkedIn) continue;



        const a = _assistidasList.find(x => x.id === id);

        // Só continua checkin se a assistida ainda for o alvo atual

        if (!a || a.id !== _currentTargetId) { proximityMap.delete(id); continue; }



        const dwellRequired = _scheduledVisitId ? _dwellTimeMs : getDwellTimeMs(a.nivelRisco);

        const dwellMet = forceCheckin || (now - entry.enteredAt >= dwellRequired);



        // Se dwell time NÃO foi atingido, verificar se ainda está no raio

        // Se dwell time JÁ foi atingido, completar check-in mesmo com GPS drift

        if (!dwellMet) {

            const dist = haversineMeters(lat, lng, a.lat, a.lng);

            if (dist > getCheckinRadiusM()) {

                proximityMap.delete(id);

                continue;

            }

        }



        if (dwellMet) {
            // ── Pré-checkin: verificar se a localização da assistida mudou no BD ──
            try {
                const { data: freshAssistida } = await supabase
                    .from('assistidas')
                    .select('latitude_residencia, longitude_residencia, temp_latitude, temp_longitude, temp_location_expires_at')
                    .eq('id', id)
                    .single();
                if (freshAssistida) {
                    const now = new Date().toISOString();
                    const useTmp = freshAssistida.temp_latitude != null
                        && freshAssistida.temp_longitude != null
                        && (!freshAssistida.temp_location_expires_at || freshAssistida.temp_location_expires_at > now);
                    const dbLat = useTmp ? freshAssistida.temp_latitude! : freshAssistida.latitude_residencia;
                    const dbLng = useTmp ? freshAssistida.temp_longitude! : freshAssistida.longitude_residencia;
                    if (dbLat != null && dbLng != null) {
                        const locDrift = Math.abs(dbLat - a.lat) + Math.abs(dbLng - a.lng);
                        if (locDrift > 0.00005) {
                            console.log(`[patrolService] 📍 Localização da assistida ${id} mudou durante patrulha — atualizando`);
                            await updateAssistidaLocation(id, dbLat, dbLng);
                            // Revalidar distância com a nova posição
                            const distAfterUpdate = haversineMeters(lat, lng, dbLat, dbLng);
                            if (distAfterUpdate > getCheckinRadiusM() && !forceCheckin) {
                                console.warn(`[patrolService] ⛔ Check-in cancelado: nova localização fora do raio (${distAfterUpdate.toFixed(0)}m)`);
                                proximityMap.delete(id);
                                continue;
                            }
                            // Atualizar referência local para cálculos posteriores
                            a.lat = dbLat;
                            a.lng = dbLng;
                        }
                    }
                }
            } catch (e) {
                console.warn('[patrolService] Falha ao verificar localização pré-checkin:', e);
            }

            // Anti-falso check-in: validar velocidade e direção
            const checkinValidation = isCheckinValid();
            if (!checkinValidation.valid) {
                console.warn(`[patrolService] ⛔ Check-in bloqueado (anti-falso): ${checkinValidation.reason}`);
                // Não deletar entry — permitir nova tentativa no próximo ciclo
                continue;
            }

            // Lock de assistida: verificar se outra viatura já tem lock
            const locked = await isAssistidaLocked(id, adminId);
            if (locked) {
                console.warn(`[patrolService] ⛔ Check-in bloqueado: assistida ${id} está com lock de outra viatura`);
                proximityMap.delete(id);
                continue;
            }

            let checkinLat = lat;
            let checkinLng = lng;

            try {
                const freshPosition = await new Promise<GeolocationPosition>((resolve, reject) => {
                    navigator.geolocation.getCurrentPosition(resolve, reject, {
                        enableHighAccuracy: true,
                        timeout: 5000,
                        maximumAge: 0,
                    });
                });

                checkinLat = freshPosition.coords.latitude;
                checkinLng = freshPosition.coords.longitude;

                currentLat = checkinLat;
                currentLng = checkinLng;
            } catch {
                // fallback para a posição já recebida no watchPosition
            }

            const freshDistance = haversineMeters(checkinLat, checkinLng, a.lat, a.lng);
            if (freshDistance > getCheckinRadiusM()) {
                proximityMap.delete(id);
                continue;
            }

            entry.checkedIn = true;

            _visitedIds.add(id);

            patrolCompletedTargets.add(id);

            // Atualizar fila dinâmica: marcar como visitada
            updateFilaItemStatus(id, 'visitada');
            syncFilaToDb();

            // Som de confirmação (operador ouve mesmo estando no Maps)

            playCheckinSound();



            savePatrolState();
            setNavigationState('VISIT_FINISHED');
            // NÃO parar o overlay aqui — ele é persistente (estilo Zoom PiP)
            // O advanceToNextTarget() vai atualizar para modo deslocamento



            if (_scheduledVisitId) {

                // Ao invés de concluir a visita direto, marca como aguardando avaliação

                // e emite evento específico para abrir o modal de relatório de visita

                supabase.from('visitas_agendadas').update({

                    status: 'aguardando_avaliacao',

                }).eq('id', _scheduledVisitId).then();

                const virtualCheckinId = `visit-${_scheduledVisitId}`;

                entry.checkinId = virtualCheckinId;

                if (typeof window !== 'undefined') {

                    window.dispatchEvent(new CustomEvent('visita-checkin-silent', {

                        detail: { assistidaId: id, checkinId: virtualCheckinId, scheduledVisitId: _scheduledVisitId }

                    }));

                }

                _currentTargetId = null;

                // Liberar lock da assistida após check-in
                releaseAssistidaLock(id, adminId);

                supabase.from('admin_locations')

                    .update({ current_target_assistida_id: null })

                    .eq('admin_id', adminId)

                    .then(() => { /* */ });

                setTimeout(() => {

                    if (watchId !== null) {

                        console.log('[patrolService] Visita agendada concluída localmente. Aguardando preenchimento do relatório para encerrar.');

                    }

                }, 2000);

                continue;

            }



            const { data, error } = await supabase.from('checkins_ronda').insert({

                assistida_id: id,

                cidade_id: a.cidade_id,

                admin_id: adminId,

                tipo: 'automatico',

                latitude: checkinLat,

                longitude: checkinLng,

                data_hora: new Date().toISOString(),

                distancia_residencia: Math.round(haversineMeters(checkinLat, checkinLng, a.lat, a.lng)),

            }).select('id').single();



            if (error) {

                console.error('Erro ao registrar check-in:', error);

            }

            if (data) {

                console.log(`✅ PB computado: ${a.nome || id} (${_visitedIds.size}/${_totalAssistidas})`);

                entry.checkinId = data.id;



                // Notificar assistida se for o primeiro checkin do dia

                notifyFirstCheckinOfDay(id, a.cidade_id, a.nome);



                if (typeof window !== 'undefined') {

                    window.dispatchEvent(new CustomEvent('patrol-checkin-silent', {

                        detail: { assistidaId: id, checkinId: data.id }

                    }));

                }

            } else {

                // Não bloquear progressão da patrulha por falha pontual no insert

                entry.checkinId = `local-${id}-${now}`;

            }



            _currentTargetId = null;

            // Liberar lock da assistida após check-in
            releaseAssistidaLock(id, adminId);

            supabase.from('admin_locations')

                .update({ current_target_assistida_id: null })

                .eq('admin_id', adminId)

                .then(() => { /* */ });



            // Nativo é autoridade única de navegação — JS NÃO avança target.
            // goToNextAssistida() no Android já selecionou e abriu Maps.
            // JS sincroniza via STATUS_CHANGE broadcast.
            // if (watchId !== null) { void advanceToNextTarget(); }

        }

    }

}



// ── Notificação de primeiro checkin do dia ───────────────────────────



async function notifyFirstCheckinOfDay(assistidaId: string, cidadeId: string, nome?: string) {

    try {

        const todayStart = new Date();

        todayStart.setHours(0, 0, 0, 0);



        const { count } = await supabase

            .from('checkins_ronda')

            .select('id', { count: 'exact', head: true })

            .eq('assistida_id', assistidaId)

            .gte('data_hora', todayStart.toISOString());



        // Se count > 1, já houve outro checkin hoje antes deste

        if (count !== null && count > 1) return;



        // Buscar usuario_id da assistida para enviar push

        const { data: assistida } = await supabase

            .from('assistidas')

            .select('usuario_id')

            .eq('id', assistidaId)

            .maybeSingle();



        if (!assistida?.usuario_id) return;



        const idempotencyKey = `checkin-day-${assistidaId}-${todayStart.toISOString().slice(0, 10)}`;



        await supabase.from('push_notification_outbox').insert({

            event_type: 'primeiro_checkin_dia',

            titulo: 'Patrulha Maria da Penha',

            mensagem: `A equipe de patrulha realizou a ronda em sua residência. Fique tranquila, estamos cuidando de você.`,

            prioridade: 'normal',

            cidade_id: cidadeId,

            assistida_id: assistidaId,

            recipient_user_ids: [assistida.usuario_id],

            payload: { assistida_nome: nome || 'Assistida' },

            idempotency_key: idempotencyKey,

        }).then(({ error }) => {

            if (error && !error.message?.includes('duplicate')) {

                console.warn('[patrolService] Erro ao notificar assistida:', error.message);

            } else {

                console.log(`[patrolService] 📲 Notificação enviada para assistida: ${nome || assistidaId}`);

            }

        });

    } catch (err) {

        console.warn('[patrolService] Erro ao verificar primeiro checkin do dia:', err);

    }

}



// ── Parar Patrulha ──────────────────────────────────────────────────────



export async function stopPatrolTracking(adminId: string, skipDbUpdate: boolean = false) {

    if (watchId !== null) {
        if (watchId !== NATIVE_WATCH_SENTINEL) {
            navigator.geolocation.clearWatch(watchId);
        }

        watchId = null;

    }
    removeNativeLocationListener?.();
    removeNativeLocationListener = null;
    removeNativeGeofenceListener?.();
    removeNativeGeofenceListener = null;
    removeNativeTimerListener?.();
    removeNativeTimerListener = null;
    removeNativeStatusListener?.();
    removeNativeStatusListener = null;
    await stopNativePatrolTracking().catch(() => undefined);
    await clearNativeCurrentTarget().catch(() => undefined);
    await stopNativeVisitOverlay().catch(() => undefined);

    if (checkInterval) {

        clearInterval(checkInterval);

        checkInterval = null;

    }

    if (patrolChannel) {

        supabase.removeChannel(patrolChannel);

        patrolChannel = null;

    }

    // Limpar Redis (posição viatura + rota cacheada)
    removeViaturaPosition(adminId);
    clearCachedRoute(adminId);

    if (assistidaLocationChannel) {
        supabase.removeChannel(assistidaLocationChannel);
        assistidaLocationChannel = null;
    }

    if (_visibilityHandler) {

        document.removeEventListener('visibilitychange', _visibilityHandler);

        _visibilityHandler = null;

    }



    currentLat = null;

    currentLng = null;

    lastSentLat = null;

    lastSentLng = null;

    proximityMap.clear();

    patrolTotalTargets = 0;

    patrolCompletedTargets.clear();

    _mapsRouteOpened = false;



    _allTargets = [];

    _targetQueue = [];

    _visitedIds.clear();

    _globalVisitedIds.clear();

    _currentTargetId = null;

    _totalAssistidas = 0;

    _dwellTimeMs = DEFAULT_DWELL_TIME_BAIXO;

    _scheduledVisitId = null;
    setNavigationState('IDLE');
    _lastColdPersistAt = 0;

    currentSessionOptions = { dwellTimeMs: DEFAULT_DWELL_TIME_BAIXO, scheduledVisitId: null };

    _adminId = '';

    _cidadeId = undefined;

    _adminName = '';

    // Reset anti-falso state
    _lastGpsSpeed = null;
    _lastGpsHeading = null;
    _headingHistory = [];

    // Reset fila dinâmica
    if (_filaSyncDebounce) { clearTimeout(_filaSyncDebounce); _filaSyncDebounce = null; }
    _currentRotaId = null;



    clearPatrolState();

    localStorage.removeItem('active_visit_id'); // Ensure active visit is cleared



    if (!skipDbUpdate) {

        await supabase.from('admin_locations').update({

            is_patrolling: false,

            current_target_assistida_id: null,

            patrol_visited: 0,

            patrol_total: 0,

            patrol_cycle: 1,

            patrol_dwell_start: null,

            patrol_dwell_required_s: 0,

            patrol_target_name: null,

        }).eq('admin_id', adminId);

    }

}



export function isPatrolling(): boolean {

    return watchId !== null;

}



// ── Sistema de Pausas ───────────────────────────────────────────────────



let _pauseStartTime: number | null = null;

let _currentRotaId: string | null = null;



function getPeriodo(): 'manha' | 'tarde' {

    const hour = new Date().getHours();

    return hour < 12 ? 'manha' : 'tarde';

}



export async function canPausePatrol(adminId: string, userType: string): Promise<{ allowed: boolean; reason?: string }> {

    // Master e Coordenador podem pausar ilimitadamente

    if (userType === 'master' || userType === 'coordenador') {

        return { allowed: true };

    }



    // Operadores: verificar limite de pausas configurado

    const maxPausas = getMaxPausasPorPeriodo();



    // Se limite for 0, bloquear pausas

    if (maxPausas === 0) {

        return {

            allowed: false,

            reason: 'Pausas desabilitadas para operadores nesta cidade.'

        };

    }



    const periodo = getPeriodo();

    const today = new Date();

    today.setHours(0, 0, 0, 0);



    const { data, error } = await supabase

        .from('patrulha_pausas')

        .select('id')

        .eq('admin_id', adminId)

        .eq('periodo', periodo)

        .gte('pausado_em', today.toISOString());



    if (error) {

        console.error('Erro ao verificar pausas:', error);

        return { allowed: false, reason: 'Erro ao verificar permissões' };

    }



    const pausasRealizadas = data?.length || 0;



    if (pausasRealizadas >= maxPausas) {

        return {

            allowed: false,

            reason: `Você já pausou ${pausasRealizadas} vez(es) no período da ${periodo === 'manha' ? 'manhã' : 'tarde'} hoje. Limite: ${maxPausas}.`

        };

    }



    return { allowed: true };

}



export async function pausePatrol(adminId: string, motivo?: string): Promise<boolean> {

    if (!isPatrolling()) return false;



    // Parar tracking GPS

    if (watchId !== null) {
        if (watchId !== NATIVE_WATCH_SENTINEL) {
            navigator.geolocation.clearWatch(watchId);
        }

        watchId = null;

    }
    removeNativeLocationListener?.();
    removeNativeLocationListener = null;
    removeNativeGeofenceListener?.();
    removeNativeGeofenceListener = null;
    removeNativeTimerListener?.();
    removeNativeTimerListener = null;
    removeNativeStatusListener?.();
    removeNativeStatusListener = null;
    await stopNativePatrolTracking().catch(() => undefined);
    await stopNativeVisitOverlay().catch(() => undefined);

    if (checkInterval) {

        clearInterval(checkInterval);

        checkInterval = null;

    }



    _pauseStartTime = Date.now();



    // Buscar rota ativa

    const { data: rotaData } = await supabase

        .from('rotas_ronda')

        .select('id')

        .eq('admin_id', adminId)

        .eq('status', 'ativa')

        .order('created_at', { ascending: false })

        .limit(1)

        .maybeSingle();



    if (rotaData) {

        _currentRotaId = rotaData.id;



        // Registrar pausa

        await supabase.from('patrulha_pausas').insert({

            rota_id: rotaData.id,

            admin_id: adminId,

            pausado_em: new Date().toISOString(),

            motivo: motivo || null,

            periodo: getPeriodo()

        });



        // Incrementar contador de pausas

        await supabase

            .from('rotas_ronda')

            .update({ pausas_count: supabase.rpc('increment', { x: 1 }) } as any)

            .eq('id', rotaData.id);

    }



    // Atualizar status no banco - marcar como pausado

    await supabase.from('admin_locations').update({

        is_paused: true,

    }).eq('admin_id', adminId);



    // Manter patrol_state e is_patrolling intactos para retomar

    return true;

}



export async function resumePatrol(adminId: string): Promise<boolean> {

    if (isPatrolling()) return false;



    const pauseDuration = _pauseStartTime ? Date.now() - _pauseStartTime : 0;



    // Buscar pausa ativa (sem retomado_em)

    const { data: pausaData } = await supabase

        .from('patrulha_pausas')

        .select('id, rota_id')

        .eq('admin_id', adminId)

        .is('retomado_em', null)

        .order('pausado_em', { ascending: false })

        .limit(1)

        .maybeSingle();



    if (pausaData) {

        // Atualizar pausa com horário de retorno

        await supabase

            .from('patrulha_pausas')

            .update({ retomado_em: new Date().toISOString() })

            .eq('id', pausaData.id);



        // Atualizar tempo total pausado na rota

        if (pauseDuration > 0) {

            const { data: rotaData } = await supabase

                .from('rotas_ronda')

                .select('tempo_pausado_ms')

                .eq('id', pausaData.rota_id)

                .single();



            if (rotaData) {

                const totalPausado = (rotaData.tempo_pausado_ms || 0) + pauseDuration;

                await supabase

                    .from('rotas_ronda')

                    .update({ tempo_pausado_ms: totalPausado })

                    .eq('id', pausaData.rota_id);

            }

        }

    }



    _pauseStartTime = null;



    // Atualizar status no banco - remover pausa

    await supabase.from('admin_locations').update({

        is_paused: false,

    }).eq('admin_id', adminId);



    // Atualizar status no banco para is_patrolling = true

    await supabase.from('admin_locations').update({

        is_patrolling: true,

    }).eq('admin_id', adminId);



    // Restaurar patrulha do estado salvo

    const restored = await resumePatrolIfActive(adminId);

    return restored;

}

