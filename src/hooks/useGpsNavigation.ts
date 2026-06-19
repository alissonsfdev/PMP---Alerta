import { useRef, useState, useCallback, useEffect } from 'react';
import * as turf from '@turf/turf';

// ── Types ──────────────────────────────────────────────────────────────────────

export interface NavPosition {
    lat: number;
    lng: number;
    accuracy: number;
    heading: number | null;
    speed: number | null;
    timestamp: number;
}

export interface RouteStep {
    instruction: string;
    roadName: string;
    location: [number, number]; // [lat, lng]
    distance: number;
    maneuverType: string;
    maneuverModifier: string;
}

export interface NavRoute {
    geometry: [number, number][]; // [lat, lng][]
    steps: RouteStep[];
    distanceMeters: number;
    durationSeconds: number;
}

export interface NavGuidance {
    instruction: string;
    roadName: string;
    distanceToManeuver: number;
    maneuverType: string;
    maneuverModifier: string;
    distanceToDestination: number;
    etaSeconds: number;
}

export interface PatrolTarget {
    id: string;
    lat: number;
    lng: number;
    name: string;
}

// ── Constants ──────────────────────────────────────────────────────────────────

const RECALC_DEVIATION_M = 40;
const RECALC_COOLDOWN_MS = 5000;
const ARRIVAL_THRESHOLD_M = 30;
const NAV_CACHE_KEY = 'pmp-local-navigation-state';
const NAV_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const OSRM_ENDPOINTS = [
    (import.meta.env.VITE_OSRM_SERVER_URL as string | undefined)?.trim() || '',
    'https://router.project-osrm.org',
    'https://routing.openstreetmap.de/routed-car',
].filter(Boolean);

// ── Helpers ────────────────────────────────────────────────────────────────────

function formatManeuver(step: any): string {
    const type = step?.maneuver?.type || 'continue';
    const modifier = step?.maneuver?.modifier || '';
    const name = step?.name || '';

    const modMap: Record<string, string> = {
        'sharp left': 'curva acentuada à esquerda',
        'left': 'esquerda',
        'slight left': 'levemente à esquerda',
        'sharp right': 'curva acentuada à direita',
        'right': 'direita',
        'slight right': 'levemente à direita',
        'straight': 'em frente',
        'uturn': 'retorno',
    };

    const modText = modMap[modifier] || modifier;
    const nameText = name ? ` na ${name}` : '';

    switch (type) {
        case 'turn':
            return `Vire à ${modText}${nameText}`;
        case 'new name':
        case 'continue':
            return modifier === 'straight' || !modifier
                ? `Siga em frente${nameText}`
                : `Mantenha-se à ${modText}${nameText}`;
        case 'merge':
            return `Entre na via${nameText}`;
        case 'on ramp':
        case 'off ramp':
            return `Pegue a saída${modText ? ' à ' + modText : ''}${nameText}`;
        case 'fork':
            return `Na bifurcação, mantenha-se à ${modText}${nameText}`;
        case 'end of road':
            return `No fim da via, vire à ${modText}${nameText}`;
        case 'roundabout':
        case 'rotary':
            return `Na rotatória, siga${nameText}`;
        case 'arrive':
            return modifier === 'left' || modifier === 'right'
                ? `Chegada à ${modText}${nameText}`
                : `Você chegou ao destino`;
        case 'depart':
            return `Siga${modText ? ' à ' + modText : ''}${nameText}`;
        default:
            return `Siga em frente${nameText}`;
    }
}

function getManeuverShortLabel(instruction: string): string {
    const t = (instruction || '').toLowerCase();
    if (t.includes('esquerda')) return 'esquerda';
    if (t.includes('direita')) return 'direita';
    if (t.includes('retorno')) return 'retorno';
    if (t.includes('rotatória') || t.includes('rotatoria')) return 'rotatória';
    if (t.includes('mantenha-se')) return 'mantenha-se';
    return 'siga em frente';
}

function isDirectional(instruction: string): boolean {
    return /(esquerda|direita|retorno|rotatória|rotatoria|mantenha-se)/i.test(instruction || '');
}

function normalizeBearingDelta(a: number, b: number): number {
    let diff = Math.abs(a - b) % 360;
    if (diff > 180) diff = 360 - diff;
    return diff;
}

function getRemainingDistanceOnRoute(
    geometry: [number, number][],
    from: [number, number],
    to?: [number, number]
): number {
    if (geometry.length < 2) return 0;
    try {
        const line = turf.lineString(geometry.map(([lat, lng]) => [lng, lat]));
        const fromPoint = turf.point([from[1], from[0]]);
        const snappedFrom = turf.nearestPointOnLine(line, fromPoint, { units: 'meters' });
        const fromLocation = snappedFrom.properties.location ?? 0;
        const totalLength = turf.length(line, { units: 'meters' });

        if (!to) {
            return Math.max(0, totalLength - fromLocation);
        }

        const toPoint = turf.point([to[1], to[0]]);
        const snappedTo = turf.nearestPointOnLine(line, toPoint, { units: 'meters' });
        const toLocation = snappedTo.properties.location ?? totalLength;

        if (toLocation <= fromLocation) return 0;
        return Math.max(0, toLocation - fromLocation);
    } catch {
        return 0;
    }
}

// ── Hook ───────────────────────────────────────────────────────────────────────

interface UseGpsNavigationOptions {
    enabled?: boolean;
    cidadeId?: string;
}

export function useGpsNavigation({
    enabled = true,
}: UseGpsNavigationOptions = {}) {
    // Position state
    const [position, setPosition] = useState<NavPosition | null>(null);
    const [bearing, setBearing] = useState(0);
    const [isMoving, setIsMoving] = useState(false);

    // Route state
    const [route, setRoute] = useState<NavRoute | null>(null);
    const [guidance, setGuidance] = useState<NavGuidance | null>(null);
    const [isNavigating, setIsNavigating] = useState(false);
    const [isCalculatingRoute, setIsCalculatingRoute] = useState(false);
    const [gpsStatus, setGpsStatus] = useState<'searching' | 'ok' | 'weak' | 'error'>('searching');
    const [routeError, setRouteError] = useState<string | null>(null);

    // Destination
    const [destination, setDestination] = useState<PatrolTarget | null>(null);

    // Internal refs
    const watchIdRef = useRef<number | null>(null);
    const prevPosRef = useRef<[number, number] | null>(null);
    const smoothBearingRef = useRef(0);
    const routeRef = useRef<NavRoute | null>(null);
    const activeStepIndexRef = useRef(0);
    const lastRecalcAtRef = useRef(0);
    const destinationRef = useRef<PatrolTarget | null>(null);
    const routeRequestIdRef = useRef(0);
    const wasNearDestinationRef = useRef(false);
    const pendingTargetIdRef = useRef<string | null>(null);
    const calcStartedAtRef = useRef<number | null>(null);
    const autoRecoverAttemptedRef = useRef(false);
    const restoredCacheRef = useRef(false);

    useEffect(() => {
        if (restoredCacheRef.current) return;
        restoredCacheRef.current = true;
        try {
            const raw = localStorage.getItem(NAV_CACHE_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw) as { destination?: PatrolTarget; route?: NavRoute; savedAt?: number };
            if (!parsed?.destination || !parsed?.route || !parsed?.savedAt) return;
            if (Date.now() - parsed.savedAt > NAV_CACHE_TTL_MS) {
                localStorage.removeItem(NAV_CACHE_KEY);
                return;
            }
            destinationRef.current = parsed.destination;
            routeRef.current = parsed.route;
            setDestination(parsed.destination);
            setRoute(parsed.route);
            setIsNavigating(true);
            setRouteError(null);
        } catch {
            localStorage.removeItem(NAV_CACHE_KEY);
        }
    }, []);

    // Keep refs in sync
    useEffect(() => { routeRef.current = route; }, [route]);
    useEffect(() => { destinationRef.current = destination; }, [destination]);

    // ── GPS Tracking ───────────────────────────────────────────────────────────

    const startGpsTracking = useCallback(() => {
        if (!enabled) return;
        if (watchIdRef.current !== null) return;

        if (!navigator.geolocation) {
            console.warn('[Nav] Geolocation not supported');
            setGpsStatus('error');
            return;
        }

        setGpsStatus(position ? (position.accuracy > 35 ? 'weak' : 'ok') : 'searching');

        watchIdRef.current = navigator.geolocation.watchPosition(
            (pos) => {
                const { latitude, longitude, accuracy, heading, speed } = pos.coords;
                const newPos: NavPosition = {
                    lat: latitude,
                    lng: longitude,
                    accuracy: accuracy || 999,
                    heading: heading,
                    speed: speed,
                    timestamp: pos.timestamp,
                };

                setPosition(newPos);
                setGpsStatus(newPos.accuracy > 35 ? 'weak' : 'ok');

                // Calculate bearing from movement
                const current: [number, number] = [latitude, longitude];
                const prev = prevPosRef.current;

                if (prev) {
                    const dist = turf.distance(
                        turf.point([prev[1], prev[0]]),
                        turf.point([current[1], current[0]]),
                        { units: 'meters' }
                    );

                    if (dist > 2) {
                        setIsMoving(true);

                        // Use GPS heading if available, otherwise calculate from movement
                        let newBearing: number;
                        if (heading !== null && heading >= 0 && speed !== null && speed > 0.5) {
                            newBearing = heading;
                        } else {
                            newBearing = turf.bearing(
                                turf.point([prev[1], prev[0]]),
                                turf.point([current[1], current[0]])
                            );
                            if (newBearing < 0) newBearing += 360;
                        }

                        // Smooth bearing transition
                        let diff = newBearing - smoothBearingRef.current;
                        if (diff > 180) diff -= 360;
                        if (diff < -180) diff += 360;
                        smoothBearingRef.current = (smoothBearingRef.current + diff * 0.4 + 360) % 360;

                        setBearing(smoothBearingRef.current);
                    } else if (dist < 0.5) {
                        setIsMoving(false);
                    }
                }

                prevPosRef.current = current;
            },
            (err) => {
                console.warn('[Nav] GPS error:', err.message);
                setGpsStatus('error');
            },
            {
                enableHighAccuracy: true,
                maximumAge: 1000,
                timeout: 8000,
            }
        );
    }, []);

    const stopGpsTracking = useCallback(() => {
        if (watchIdRef.current !== null) {
            navigator.geolocation.clearWatch(watchIdRef.current);
            watchIdRef.current = null;
        }
        setGpsStatus('searching');
    }, []);

    useEffect(() => {
        if (!enabled) {
            stopGpsTracking();
        }
    }, [enabled, stopGpsTracking]);

    // ── OSRM Route Fetching ────────────────────────────────────────────────────

    const fetchRoute = useCallback(async (
        from: [number, number],
        to: [number, number]
    ): Promise<NavRoute | null> => {
        const buildUrl = (baseUrl: string) => {
            const params = new URLSearchParams({
                overview: 'full',
                geometries: 'geojson',
                steps: 'true',
                continue_straight: 'true',
            });

            const originBearing = smoothBearingRef.current;
            if (isMoving && Number.isFinite(originBearing)) {
                params.set('bearings', `${Math.round(originBearing)},45;0,360`);
            }

            return `${baseUrl}/route/v1/driving/${from[1]},${from[0]};${to[1]},${to[0]}?${params.toString()}`;
        };

        const fetchFromEndpoint = async (baseUrl: string) => {
            const controller = new AbortController();
            const timeoutId = window.setTimeout(() => controller.abort(), 2500);
            try {
                const url = buildUrl(baseUrl);
                const response = await fetch(url, { signal: controller.signal });
                if (!response.ok) throw new Error(`OSRM ${response.status}`);
                return await response.json();
            } finally {
                window.clearTimeout(timeoutId);
            }
        };

        const parseOsrm = (data: any): NavRoute | null => {
            const routeData = data?.routes?.[0];
            if (!routeData?.geometry?.coordinates?.length) return null;

            const coords = routeData.geometry.coordinates as [number, number][];
            const latLngs = coords.map(([lng, lat]) => [lat, lng] as [number, number]);

            const allSteps = routeData.legs?.flatMap((leg: any) => leg?.steps || []) || [];

            const steps: RouteStep[] = allSteps
                .map((step: any) => ({
                    instruction: formatManeuver(step),
                    roadName: step?.name || step?.ref || '',
                    location: step?.maneuver?.location
                        ? [step.maneuver.location[1], step.maneuver.location[0]] as [number, number]
                        : null,
                    distance: Number(step?.distance || 0),
                    maneuverType: step?.maneuver?.type || 'continue',
                    maneuverModifier: step?.maneuver?.modifier || '',
                }))
                .filter((s: any) => s.location !== null);

            return {
                geometry: latLngs,
                steps,
                distanceMeters: routeData.distance || 0,
                durationSeconds: routeData.duration || 0,
            };
        };

        try {
            const firstData = await Promise.any(
                OSRM_ENDPOINTS.map(ep => fetchFromEndpoint(ep))
            );

            const firstRoute = parseOsrm(firstData);
            if (!firstRoute) return null;

            const directMeters = turf.distance(
                turf.point([from[1], from[0]]),
                turf.point([to[1], to[0]]),
                { units: 'meters' }
            );

            const ratio = directMeters > 0 ? (firstRoute.distanceMeters / directMeters) : 1;
            const shouldTryOtherEndpoints = directMeters >= 250 && ratio >= 3.2;

            if (!shouldTryOtherEndpoints) return firstRoute;

            const results = await Promise.allSettled(OSRM_ENDPOINTS.map(ep => fetchFromEndpoint(ep)));
            const candidates = results
                .filter((r): r is PromiseFulfilledResult<any> => r.status === 'fulfilled')
                .map(r => parseOsrm(r.value))
                .filter(Boolean) as NavRoute[];

            if (candidates.length === 0) return firstRoute;

            candidates.sort((a, b) =>
                (a.distanceMeters - b.distanceMeters) || (a.durationSeconds - b.durationSeconds)
            );
            return candidates[0] || firstRoute;
        } catch (err) {
            console.warn('[Nav] Route fetch failed:', err);
            return null;
        }
    }, [isMoving]);

    // ── Navigate To ────────────────────────────────────────────────────────────

    const navigateTo = useCallback(async (target: PatrolTarget) => {
        const pos = prevPosRef.current;
        if (!pos) {
            console.warn('[Nav] No position available to start navigation');
            destinationRef.current = target;
            pendingTargetIdRef.current = target.id;
            setDestination(target);
            setRoute(null);
            setGuidance(null);
            setIsNavigating(true);
            setIsCalculatingRoute(false);
            calcStartedAtRef.current = null;
            autoRecoverAttemptedRef.current = false;
            setRouteError(null);
            setGpsStatus('searching');
            return;
        }

        const samePendingTarget = pendingTargetIdRef.current === target.id
            && !!destinationRef.current
            && Math.abs(destinationRef.current.lat - target.lat) < 0.000001
            && Math.abs(destinationRef.current.lng - target.lng) < 0.000001;
        if (samePendingTarget && isCalculatingRoute) return;

        const sameTargetId = destinationRef.current?.id === target.id;
        const sameTargetCoords = !!destinationRef.current
            && Math.abs(destinationRef.current.lat - target.lat) < 0.000001
            && Math.abs(destinationRef.current.lng - target.lng) < 0.000001;
        if (sameTargetId && sameTargetCoords && routeRef.current && isNavigating) return;

        pendingTargetIdRef.current = target.id;
        setDestination(target);
        setIsNavigating(true);
        setIsCalculatingRoute(true);
        calcStartedAtRef.current = Date.now();
        autoRecoverAttemptedRef.current = false;
        setRouteError(null);
        wasNearDestinationRef.current = false;

        const requestId = ++routeRequestIdRef.current;

        try {
            const navRoute = await fetchRoute(pos, [target.lat, target.lng]);

            if (requestId !== routeRequestIdRef.current) return;

            if (navRoute) {
                activeStepIndexRef.current = 0;
                setRoute(navRoute);
                updateGuidance(navRoute, pos);
                setRouteError(null);
                setIsNavigating(true);
            } else {
                setRoute(null);
                setGuidance(null);
                setRouteError('Sem conexão para recalcular rota.');
                setIsNavigating(false);
            }
        } finally {
            if (requestId === routeRequestIdRef.current) {
                pendingTargetIdRef.current = null;
                setIsCalculatingRoute(false);
                calcStartedAtRef.current = null;
            }
        }
    }, [fetchRoute, isCalculatingRoute, isNavigating]);

    const stopNavigation = useCallback(() => {
        routeRequestIdRef.current += 1;
        routeRef.current = null;
        destinationRef.current = null;
        setIsNavigating(false);
        setIsCalculatingRoute(false);
        calcStartedAtRef.current = null;
        autoRecoverAttemptedRef.current = false;
        setRoute(null);
        setGuidance(null);
        setDestination(null);
        setRouteError(null);
        activeStepIndexRef.current = 0;
        wasNearDestinationRef.current = false;
        pendingTargetIdRef.current = null;
        localStorage.removeItem(NAV_CACHE_KEY);
    }, []);

    // ── Guidance Update ────────────────────────────────────────────────────────

    const updateGuidance = useCallback((navRoute: NavRoute, pos: [number, number]) => {
        if (!navRoute || navRoute.steps.length === 0) return;

        const steps = navRoute.steps;
        const currentIdx = Math.min(activeStepIndexRef.current, steps.length - 1);

        // Find closest step
        const searchStart = Math.max(0, currentIdx - 1);
        const searchEnd = Math.min(steps.length - 1, currentIdx + 3);
        let bestIdx = currentIdx;
        let bestDist = turf.distance(
            turf.point([pos[1], pos[0]]),
            turf.point([steps[currentIdx].location[1], steps[currentIdx].location[0]]),
            { units: 'meters' }
        );

        for (let i = searchStart; i <= searchEnd; i++) {
            const d = turf.distance(
                turf.point([pos[1], pos[0]]),
                turf.point([steps[i].location[1], steps[i].location[0]]),
                { units: 'meters' }
            );
            if (d < bestDist) {
                bestDist = d;
                bestIdx = i;
            }
        }

        if (bestIdx !== currentIdx) {
            if (bestIdx > currentIdx && (bestDist <= 35 || bestDist + 20 < turf.distance(
                turf.point([pos[1], pos[0]]),
                turf.point([steps[currentIdx].location[1], steps[currentIdx].location[0]]),
                { units: 'meters' }
            ))) {
                activeStepIndexRef.current = bestIdx;
            }
        }

        // Find next directional instruction for display
        const activeIdx = Math.min(activeStepIndexRef.current, steps.length - 1);
        let guidanceIdx = activeIdx;

        if (!isDirectional(steps[activeIdx]?.instruction || '')) {
            for (let i = activeIdx + 1; i <= Math.min(steps.length - 1, activeIdx + 4); i++) {
                if (isDirectional(steps[i]?.instruction || '')) {
                    guidanceIdx = i;
                    break;
                }
            }
        }

        const guidanceStep = steps[guidanceIdx];
        const distToManeuver = guidanceStep?.location
            ? getRemainingDistanceOnRoute(navRoute.geometry, pos, guidanceStep.location)
            : 0;

        // Distance to destination following the blue route geometry
        const distToDest = getRemainingDistanceOnRoute(navRoute.geometry, pos);

        // Simple ETA: remaining distance / average speed (assume 30 km/h in urban)
        const avgSpeedMs = 8.3; // ~30 km/h
        const etaSec = Math.round(distToDest / avgSpeedMs);

        setGuidance({
            instruction: guidanceStep.instruction,
            roadName: guidanceStep.roadName || steps[activeIdx]?.roadName || '',
            distanceToManeuver: Math.round(distToManeuver),
            maneuverType: guidanceStep.maneuverType,
            maneuverModifier: guidanceStep.maneuverModifier,
            distanceToDestination: Math.round(distToDest),
            etaSeconds: etaSec,
        });
    }, []);

    const recalculateRoute = useCallback(async (): Promise<boolean> => {
        const pos = prevPosRef.current;
        const target = destinationRef.current;
        if (!pos || !target) return false;

        setIsCalculatingRoute(true);
        calcStartedAtRef.current = Date.now();
        autoRecoverAttemptedRef.current = true;
        setRouteError(null);

        const requestId = ++routeRequestIdRef.current;
        pendingTargetIdRef.current = null;

        try {
            const navRoute = await fetchRoute(pos, [target.lat, target.lng]);
            if (requestId !== routeRequestIdRef.current) return false;

            if (navRoute) {
                activeStepIndexRef.current = 0;
                setRoute(navRoute);
                updateGuidance(navRoute, pos);
                setRouteError(null);
                setIsNavigating(true);
                return true;
            }

            setRoute(null);
            setGuidance(null);
            setRouteError('Sem conexão para recalcular rota.');
            setIsNavigating(false);
            return false;
        } finally {
            if (requestId === routeRequestIdRef.current) {
                setIsCalculatingRoute(false);
                calcStartedAtRef.current = null;
            }
        }
    }, [fetchRoute, updateGuidance]);

    // ── Route Following Logic ──────────────────────────────────────────────────

    // Get bearing from route geometry at current position
    const getRouteBearing = useCallback((): number | null => {
        const r = routeRef.current;
        if (!r || r.geometry.length < 2 || !prevPosRef.current) return null;

        const pos = prevPosRef.current;
        const line = turf.lineString(r.geometry.map(([lat, lng]) => [lng, lat]));
        const pt = turf.point([pos[1], pos[0]]);
        const snapped = turf.nearestPointOnLine(line, pt);

        // Find the segment index
        const idx = snapped.properties.index ?? 0;
        const geom = r.geometry;

        if (idx < geom.length - 1) {
            let b = turf.bearing(
                turf.point([geom[idx][1], geom[idx][0]]),
                turf.point([geom[idx + 1][1], geom[idx + 1][0]])
            );
            if (b < 0) b += 360;
            return b;
        }

        return null;
    }, []);

    // Auto recalculate when off route
    useEffect(() => {
        if (!isNavigating || !position || !route || !destination) return;

        const pos: [number, number] = [position.lat, position.lng];
        const line = turf.lineString(route.geometry.map(([lat, lng]) => [lng, lat]));
        const pt = turf.point([pos[1], pos[0]]);
        const snapped = turf.nearestPointOnLine(line, pt);
        const distFromRoute = (snapped.properties.dist ?? 0) * 1000; // km to meters
        const snappedIndex = Math.min(snapped.properties.index ?? 0, Math.max(route.geometry.length - 2, 0));
        let routeSegmentBearing = 0;
        if (route.geometry.length >= 2) {
            routeSegmentBearing = getRouteBearing() ?? turf.bearing(
                turf.point([route.geometry[snappedIndex][1], route.geometry[snappedIndex][0]]),
                turf.point([route.geometry[Math.min(snappedIndex + 1, route.geometry.length - 1)][1], route.geometry[Math.min(snappedIndex + 1, route.geometry.length - 1)][0]])
            );
            if (routeSegmentBearing < 0) routeSegmentBearing += 360;
        }
        const headingForCheck = position.heading !== null && position.heading >= 0 ? position.heading : bearing;
        const bearingDelta = normalizeBearingDelta(headingForCheck, routeSegmentBearing);

        const now = Date.now();
        const shouldFastRecalc =
            distFromRoute > RECALC_DEVIATION_M ||
            (isMoving && distFromRoute > 50 && bearingDelta > 65) ||
            (isMoving && distFromRoute > 40 && bearingDelta > 85) ||
            (isMoving && distFromRoute > 20 && bearingDelta > 120);
        const distanceToDestination = getRemainingDistanceOnRoute(route.geometry, pos);
        const isNearDestination = distanceToDestination <= 50;

        if (wasNearDestinationRef.current && distanceToDestination > 60 && now - lastRecalcAtRef.current > 800) {
            lastRecalcAtRef.current = now;
            const requestId = ++routeRequestIdRef.current;

            fetchRoute(pos, [destination.lat, destination.lng]).then((newRoute) => {
                if (requestId !== routeRequestIdRef.current) return;
                if (newRoute) {
                    activeStepIndexRef.current = 0;
                    setRoute(newRoute);
                    updateGuidance(newRoute, pos);
                }
            });
        }

        wasNearDestinationRef.current = isNearDestination;

        if (shouldFastRecalc && now - lastRecalcAtRef.current > RECALC_COOLDOWN_MS) {
            lastRecalcAtRef.current = now;
            const requestId = ++routeRequestIdRef.current;

            fetchRoute(pos, [destination.lat, destination.lng]).then((newRoute) => {
                if (requestId !== routeRequestIdRef.current) return;
                if (newRoute) {
                    activeStepIndexRef.current = 0;
                    setRoute(newRoute);
                }
            });
        }

        // Update guidance
        updateGuidance(route, pos);

    }, [position, isNavigating, route, destination, fetchRoute, updateGuidance, getRouteBearing, isMoving, bearing]);

    // Check arrival
    const checkArrival = useCallback((): boolean => {
        if (!position || !destination) return false;

        const dist = turf.distance(
            turf.point([position.lng, position.lat]),
            turf.point([destination.lng, destination.lat]),
            { units: 'meters' }
        );

        return dist <= ARRIVAL_THRESHOLD_M;
    }, [position, destination]);

    // ── Cleanup ────────────────────────────────────────────────────────────────

    useEffect(() => {
        return () => {
            if (watchIdRef.current !== null) {
                navigator.geolocation.clearWatch(watchIdRef.current);
            }
        };
    }, []);

    useEffect(() => {
        if (!isCalculatingRoute) return;

        const interval = window.setInterval(() => {
            if (!calcStartedAtRef.current) return;
            if (autoRecoverAttemptedRef.current) return;

            const elapsedMs = Date.now() - calcStartedAtRef.current;
            if (elapsedMs >= 8000) {
                autoRecoverAttemptedRef.current = true;
                void recalculateRoute();
            }
        }, 1000);

        return () => window.clearInterval(interval);
    }, [isCalculatingRoute, recalculateRoute]);

    useEffect(() => {
        if (!isNavigating) return;
        if (isCalculatingRoute) return;
        if (routeRef.current) return;
        if (!destinationRef.current) return;
        if (!prevPosRef.current) return;

        void recalculateRoute();
    }, [isNavigating, isCalculatingRoute, position, destination, recalculateRoute]);

    useEffect(() => {
        if (!isNavigating || !destination || !route) return;
        try {
            localStorage.setItem(NAV_CACHE_KEY, JSON.stringify({
                destination,
                route,
                savedAt: Date.now(),
            }));
        } catch {
            return;
        }
    }, [isNavigating, destination, route]);

    return {
        // State
        position,
        bearing,
        isMoving,
        route,
        guidance,
        isNavigating,
        isCalculatingRoute,
        gpsStatus,
        routeError,
        destination,

        // Actions
        startGpsTracking,
        stopGpsTracking,
        navigateTo,
        recalculateRoute,
        stopNavigation,
        checkArrival,
        getRouteBearing,
        fetchRoute,

        // Utilities
        getManeuverShortLabel,
        isDirectional,
    };
}
