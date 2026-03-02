/**
 * sosTrackingService.ts
 * 
 * Gerencia o rastreamento em tempo real do SOS para a assistida.
 * - Inicia quando o SOS é acionado.
 * - Atualiza Supabase a cada 40m e Redis constantemente.
 * - Encerra quando o SOS muda de status para finalizado/cancelado.
 */
import { supabase } from '../lib/supabase';
import { haversineMeters } from './patrolService';
import { updateSosRedisLocation } from '../lib/redis';

let sosWatchId: number | null = null;
let lastUpdateLat: number | null = null;
let lastUpdateLng: number | null = null;

const MOVE_THRESHOLD = 40; // 40m conforme solicitado

export function startSosMovementTracking(sosId: string, initialLat: number, initialLng: number) {
    if (sosWatchId !== null) return;

    lastUpdateLat = initialLat;
    lastUpdateLng = initialLng;

    // Initial update to Redis
    updateSosRedisLocation(sosId, initialLat, initialLng);

    sosWatchId = navigator.geolocation.watchPosition(
        async (pos) => {
            const { latitude, longitude } = pos.coords;

            // Redis update can be done on every GPS change for maximum "real-time" responsiveness:
            updateSosRedisLocation(sosId, latitude, longitude);

            // Throttling for database (Supabase) — every 40 meters tracked:
            if (lastUpdateLat !== null && lastUpdateLng !== null) {
                const moved = haversineMeters(lastUpdateLat, lastUpdateLng, latitude, longitude);
                if (moved < MOVE_THRESHOLD) return;
            }

            lastUpdateLat = latitude;
            lastUpdateLng = longitude;

            // Update Supabase persistently
            await supabase.from('alertas_sos').update({
                latitude_atual: latitude,
                longitude_atual: longitude,
            }).eq('id', sosId);

            console.log(`[SOS Tracking] Updated position (${latitude}, ${longitude}) - Moved > ${MOVE_THRESHOLD}m`);
        },
        (err) => console.error('[SOS Tracking Error]', err),
        {
            enableHighAccuracy: true,
            maximumAge: 5000,
            timeout: 10000
        }
    );
}

export function stopSosMovementTracking() {
    if (sosWatchId !== null) {
        navigator.geolocation.clearWatch(sosWatchId);
        sosWatchId = null;
    }
    lastUpdateLat = null;
    lastUpdateLng = null;
}

export function isTrackingSos(): boolean {
    return sosWatchId !== null;
}
