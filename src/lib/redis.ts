import { Redis } from '@upstash/redis';

// Note: These must be added to your .env file:
// VITE_UPSTASH_REDIS_REST_URL=https://...upstash.io
// VITE_UPSTASH_REDIS_REST_TOKEN=...

const url = import.meta.env.VITE_UPSTASH_REDIS_REST_URL;
const token = import.meta.env.VITE_UPSTASH_REDIS_REST_TOKEN;

// Initialize client only if credentials exist to avoid crashing
export const redis = (url && token)
    ? new Redis({ url, token })
    : null;

/**
 * Helper to update SOS location in Redis periodically.
 * The key is formatted as `sos_tracking:${sosId}`.
 */
export async function updateSosRedisLocation(sosId: string, lat: number, lng: number) {
    if (!redis) return;
    try {
        await redis.set(`sos_tracking:${sosId}`, JSON.stringify({ lat, lng, timestamp: Date.now() }), { ex: 300 }); // Expires in 5 minutes (auto-purge)
    } catch (err) {
        console.error('Redis update error:', err);
    }
}

/**
 * Fetch current SOS location from Redis.
 */
export async function getSosRedisLocation(sosId: string): Promise<{ lat: number, lng: number } | null> {
    if (!redis) return null;
    try {
        const data = await redis.get(`sos_tracking:${sosId}`);
        return data as { lat: number, lng: number } | null;
    } catch (err) {
        console.error('Redis fetch error:', err);
        return null;
    }
}

// ── Posições de Viaturas em Tempo Real ──────────────────────────────────

export interface ViaturaPosition {
    admin_id: string;
    nome: string;
    lat: number;
    lng: number;
    velocidade: number;
    direcao: number;
    status: 'patrulha' | 'visita' | 'sos' | 'parado';
    timestamp: number;
}

const VIATURA_KEY_PREFIX = 'viaturas:posicoes:';
const VIATURA_TTL_S = 60;

/**
 * Salvar posição da viatura no Redis (TTL 60s - auto-purge se offline).
 */
export async function updateViaturaPosition(
    adminId: string,
    nome: string,
    lat: number,
    lng: number,
    velocidade: number,
    direcao: number,
    status: ViaturaPosition['status'],
    timestamp: number
): Promise<void> {
    if (!redis) return;
    try {
        const payload: ViaturaPosition = { admin_id: adminId, nome, lat, lng, velocidade, direcao, status, timestamp };
        await redis.set(`${VIATURA_KEY_PREFIX}${adminId}`, JSON.stringify(payload), { ex: VIATURA_TTL_S });
    } catch (err) {
        console.error('[Redis] Erro ao salvar posição viatura:', err);
    }
}

/**
 * Buscar posição de uma viatura específica.
 */
export async function getViaturaPosition(adminId: string): Promise<ViaturaPosition | null> {
    if (!redis) return null;
    try {
        const data = await redis.get(`${VIATURA_KEY_PREFIX}${adminId}`);
        if (!data) return null;
        return (typeof data === 'string' ? JSON.parse(data) : data) as ViaturaPosition;
    } catch (err) {
        console.error('[Redis] Erro ao buscar posição viatura:', err);
        return null;
    }
}

/**
 * Buscar todas as posições de viaturas ativas.
 * Usa SCAN para encontrar todas as keys com prefixo viaturas:posicoes:
 */
export async function getAllViaturasPositions(): Promise<ViaturaPosition[]> {
    if (!redis) return [];
    try {
        const keys: string[] = [];
        let cursor = 0;
        do {
            const result = await redis.scan(cursor, { match: `${VIATURA_KEY_PREFIX}*`, count: 100 });
            cursor = Number(result[0]);
            keys.push(...result[1]);
        } while (cursor !== 0);

        if (keys.length === 0) return [];

        const values = await redis.mget<string[]>(...keys);
        return values
            .filter((v): v is string => v !== null)
            .map(v => (typeof v === 'string' ? JSON.parse(v) : v) as ViaturaPosition);
    } catch (err) {
        console.error('[Redis] Erro ao buscar posições viaturas:', err);
        return [];
    }
}

/**
 * Remover posição da viatura (quando sai de patrulha).
 */
export async function removeViaturaPosition(adminId: string): Promise<void> {
    if (!redis) return;
    try {
        await redis.del(`${VIATURA_KEY_PREFIX}${adminId}`);
    } catch (err) {
        console.error('[Redis] Erro ao remover posição viatura:', err);
    }
}

// ── Pré-cache de Rotas ──────────────────────────────────────────────────

export interface CachedRoute {
    geometry: [number, number][];
    steps: any[];
    distanceMeters: number;
    durationSeconds: number;
    calculatedAt: number;
}

const ROUTE_CACHE_PREFIX = 'rotas:precalc:';
const ROUTE_CACHE_TTL_S = 300;

/**
 * Salvar rota pré-calculada no Redis.
 */
export async function cachePreCalculatedRoute(adminId: string, route: CachedRoute): Promise<void> {
    if (!redis) return;
    try {
        await redis.set(`${ROUTE_CACHE_PREFIX}${adminId}`, JSON.stringify(route), { ex: ROUTE_CACHE_TTL_S });
    } catch (err) {
        console.error('[Redis] Erro ao cachear rota:', err);
    }
}

/**
 * Buscar rota pré-calculada do cache.
 */
export async function getCachedRoute(adminId: string): Promise<CachedRoute | null> {
    if (!redis) return null;
    try {
        const data = await redis.get(`${ROUTE_CACHE_PREFIX}${adminId}`);
        if (!data) return null;
        return (typeof data === 'string' ? JSON.parse(data) : data) as CachedRoute;
    } catch (err) {
        console.error('[Redis] Erro ao buscar rota cacheada:', err);
        return null;
    }
}

/**
 * Limpar rota pré-calculada.
 */
export async function clearCachedRoute(adminId: string): Promise<void> {
    if (!redis) return;
    try {
        await redis.del(`${ROUTE_CACHE_PREFIX}${adminId}`);
    } catch (err) {
        console.error('[Redis] Erro ao limpar rota cacheada:', err);
    }
}
