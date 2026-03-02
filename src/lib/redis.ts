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
