import { Capacitor, registerPlugin } from '@capacitor/core';

type NavigationProvider = 'internal' | 'google' | 'waze';
type NavigationRouteMode = 'default' | 'no_tolls' | 'no_highways';

interface StartTrackingOptions {
    highFrequencyMs?: number;
    lowFrequencyMs?: number;
    stationarySpeedMps?: number;
}

interface TargetPayload {
    id: string;
    lat: number;
    lng: number;
    name?: string;
    radiusMeters?: number;
}

interface LocationPayload {
    latitude: number;
    longitude: number;
    accuracy?: number;
    speed?: number | null;
    heading?: number | null;
    timestamp?: number;
}

interface GeofencePayload {
    targetId?: string;
    targetName?: string;
    distanceMeters?: number;
    timestamp?: number;
}

interface OverlayVisitPayload {
    mode: 'patrulha' | 'visita' | 'sos';
    title: string;
    remainingSeconds: number;
}

interface PatrolNativePlugin {
    startTracking(options?: StartTrackingOptions): Promise<{ started: boolean }>;
    stopTracking(): Promise<{ stopped: boolean }>;
    setCurrentTarget(target: TargetPayload): Promise<{ ok: boolean }>;
    clearCurrentTarget(): Promise<{ ok: boolean }>;
    openNavigation(options: { provider: NavigationProvider; latitude: number; longitude: number; routeMode?: NavigationRouteMode }): Promise<{ opened: boolean }>;
    setNavigationPreference(options: { provider: NavigationProvider }): Promise<{ ok: boolean }>;
    getNavigationPreference(): Promise<{ provider: NavigationProvider }>;
    addListener(eventName: 'locationUpdate', listenerFunc: (event: LocationPayload) => void): Promise<{ remove: () => Promise<void> }>;
    addListener(eventName: 'geofenceEnter', listenerFunc: (event: GeofencePayload) => void): Promise<{ remove: () => Promise<void> }>;
    canDrawOverlay(): Promise<{ granted: boolean }>;
    openOverlayPermissionSettings(): Promise<{ opened: boolean }>;
    startVisitOverlay(options: OverlayVisitPayload): Promise<{ started: boolean }>;
    updateVisitOverlay(options: OverlayVisitPayload): Promise<{ updated: boolean }>;
    stopVisitOverlay(): Promise<{ stopped: boolean }>;
}

const PatrolNative = registerPlugin<PatrolNativePlugin>('PatrolNative');

const NAV_PREF_KEY = 'pmp-patrol-navigation-provider';

export type PatrolNavigationProvider = NavigationProvider;
export type PatrolNavigationRouteMode = NavigationRouteMode;

export function isNativePatrolBridgeAvailable(): boolean {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function startNativePatrolTracking(): Promise<void> {
    if (!isNativePatrolBridgeAvailable()) return;
    await PatrolNative.startTracking({
        highFrequencyMs: 3000,
        lowFrequencyMs: 10000,
        stationarySpeedMps: 0.8,
    });
}

export async function stopNativePatrolTracking(): Promise<void> {
    if (!isNativePatrolBridgeAvailable()) return;
    await PatrolNative.stopTracking();
}

export async function setNativeCurrentTarget(target: TargetPayload): Promise<void> {
    if (!isNativePatrolBridgeAvailable()) return;
    await PatrolNative.setCurrentTarget({ ...target, radiusMeters: target.radiusMeters ?? 30 });
}

export async function clearNativeCurrentTarget(): Promise<void> {
    if (!isNativePatrolBridgeAvailable()) return;
    await PatrolNative.clearCurrentTarget();
}

export async function openNativeNavigation(
    provider: NavigationProvider,
    latitude: number,
    longitude: number,
    routeMode: NavigationRouteMode = 'default'
): Promise<boolean> {
    if (!isNativePatrolBridgeAvailable()) return false;
    const response = await PatrolNative.openNavigation({ provider, latitude, longitude, routeMode });
    return Boolean(response?.opened);
}

export function addNativeLocationListener(listener: (event: LocationPayload) => void): () => void {
    if (!isNativePatrolBridgeAvailable()) {
        return () => undefined;
    }
    let remover: { remove: () => Promise<void> } | null = null;
    PatrolNative.addListener('locationUpdate', listener)
        .then((registered) => { remover = registered; })
        .catch(() => undefined);
    return () => {
        remover?.remove().catch(() => undefined);
    };
}

export function addNativeGeofenceListener(listener: (event: GeofencePayload) => void): () => void {
    if (!isNativePatrolBridgeAvailable()) {
        return () => undefined;
    }
    let remover: { remove: () => Promise<void> } | null = null;
    PatrolNative.addListener('geofenceEnter', listener)
        .then((registered) => { remover = registered; })
        .catch(() => undefined);
    return () => {
        remover?.remove().catch(() => undefined);
    };
}

export async function setPatrolNavigationPreference(provider: NavigationProvider): Promise<void> {
    if (isNativePatrolBridgeAvailable()) {
        await PatrolNative.setNavigationPreference({ provider });
        return;
    }
    localStorage.setItem(NAV_PREF_KEY, provider);
}

export async function getPatrolNavigationPreference(): Promise<NavigationProvider> {
    if (isNativePatrolBridgeAvailable()) {
        const result = await PatrolNative.getNavigationPreference();
        return result?.provider || 'internal';
    }
    const provider = localStorage.getItem(NAV_PREF_KEY) as NavigationProvider | null;
    if (provider === 'google' || provider === 'waze' || provider === 'internal') {
        return provider;
    }
    return 'internal';
}

export async function canDrawNativeOverlay(): Promise<boolean> {
    if (!isNativePatrolBridgeAvailable()) return false;
    const result = await PatrolNative.canDrawOverlay();
    return !!result?.granted;
}

export async function openNativeOverlayPermissionSettings(): Promise<boolean> {
    if (!isNativePatrolBridgeAvailable()) return false;
    const result = await PatrolNative.openOverlayPermissionSettings();
    return !!result?.opened;
}

export async function startNativeVisitOverlay(mode: OverlayVisitPayload['mode'], title: string, remainingSeconds: number, _lat?: number, _lng?: number): Promise<void> {
    if (!isNativePatrolBridgeAvailable()) return;
    await PatrolNative.startVisitOverlay({
        mode,
        title,
        remainingSeconds: Math.max(0, Math.floor(remainingSeconds)),
    });
}

export async function updateNativeVisitOverlay(mode: OverlayVisitPayload['mode'], title: string, remainingSeconds: number, _lat?: number, _lng?: number): Promise<void> {
    if (!isNativePatrolBridgeAvailable()) return;
    await PatrolNative.updateVisitOverlay({
        mode,
        title,
        remainingSeconds: Math.max(0, Math.floor(remainingSeconds)),
    });
}

export async function stopNativeVisitOverlay(): Promise<void> {
    if (!isNativePatrolBridgeAvailable()) return;
    await PatrolNative.stopVisitOverlay();
}

// ── Stubs for native-only features (not yet implemented on web) ──

export function addNativeTimerFinishedListener(listener: () => void): () => void {
    if (!isNativePatrolBridgeAvailable()) return () => undefined;
    // TODO: wire to native event
    void listener;
    return () => undefined;
}

export function addNativeStatusChangeListener(listener: (event: { status: string; targetId?: string; targetName?: string; targetLat?: number; targetLng?: number }) => void): () => void {
    if (!isNativePatrolBridgeAvailable()) return () => undefined;
    void listener;
    return () => undefined;
}

export async function setNativeCheckinRadius(radiusMeters: number): Promise<void> {
    if (!isNativePatrolBridgeAvailable()) return;
    void radiusMeters;
    // TODO: wire to native
}

export async function setNativeRouteTargets(targets: { id: string; lat: number; lng: number; mode?: string; name?: string; cidade_id?: string }[], dwellTimeMs?: number): Promise<void> {
    if (!isNativePatrolBridgeAvailable()) return;
    void targets; void dwellTimeMs;
    // TODO: wire to native
}

export async function getNativePatrolStatus(): Promise<{ targetId?: string; targetName?: string; status?: string; checkinActive?: boolean; targetLat?: number; targetLng?: number } | null> {
    if (!isNativePatrolBridgeAvailable()) return null;
    // TODO: wire to native
    return null;
}

export async function configureNativeCheckinApi(url: string, apiKey: string, adminId: string, cidadeId?: string): Promise<void> {
    if (!isNativePatrolBridgeAvailable()) return;
    void url; void apiKey; void adminId; void cidadeId;
    // TODO: wire to native
}
