import { useEffect, useRef, useCallback, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import * as turf from '@turf/turf';
import type { NavPosition, NavRoute, NavGuidance, PatrolTarget } from '../hooks/useGpsNavigation';
import { Navigation, LocateFixed, ChevronUp, ChevronDown, Minus, Maximize2, Map as MapIcon, RefreshCw, RotateCcw, RotateCw, Compass } from 'lucide-react';

// ── Types ──────────────────────────────────────────────────────────────────────

interface NavigationMapProps {
    position: NavPosition | null;
    bearing: number;
    isMoving: boolean;
    route: NavRoute | null;
    guidance: NavGuidance | null;
    destination: PatrolTarget | null;
    isNavigating: boolean;
    isCalculatingRoute: boolean;
    getRouteBearing: () => number | null;
    getManeuverShortLabel: (instruction: string) => string;
    // Patrol info
    patrolProgress?: { completed: number; total: number; cycleNumber: number };
    dwellCountdown?: { remainingMs: number; requiredMs: number; elapsedMs: number } | null;
    gpsAccuracy?: number | null;
    gpsStatus?: 'searching' | 'ok' | 'weak' | 'error';
    routeError?: string | null;
    mapMode?: 'street' | 'satellite';
    // Markers to display on nav map
    assistidaMarkers?: Array<{ id: string; lat: number; lng: number; name: string; isTarget?: boolean; fotoUrl?: string; status?: string; isSos?: boolean }>;
    // Callbacks
    onAssistidaSelect?: (assistidaId: string) => void;
    onRecenter?: () => void;
    onManualInteraction?: () => void;
    onRecalculateRoute?: () => void;
}

// ── Constants ──────────────────────────────────────────────────────────────────

const NAV_ZOOM = 18.3;
const NAV_PITCH = 60;
const FOLLOW_SPEED = 0.7; // seconds for easeTo animation
const FOLLOW_OFFSET_Y = 210;
const CAMERA_LOOKAHEAD_M = 70;

function trimRouteAhead(
    geometry: [number, number][],
    position: NavPosition | null
): [number, number][] {
    if (!position || geometry.length < 2) return geometry;
    try {
        const line = turf.lineString(geometry.map(([lat, lng]) => [lng, lat]));
        const point = turf.point([position.lng, position.lat]);
        const snapped = turf.nearestPointOnLine(line, point, { units: 'meters' });
        const startDistance = snapped.properties.location ?? 0;
        const totalDistance = turf.length(line, { units: 'meters' });
        const sliced = turf.lineSliceAlong(line, startDistance, totalDistance, { units: 'meters' });
        const coords = (sliced.geometry.coordinates || []).map(([lng, lat]) => [lat, lng] as [number, number]);
        if (coords.length >= 2) {
            coords[0] = [position.lat, position.lng];
            return coords;
        }
        return [[position.lat, position.lng], geometry[geometry.length - 1]];
    } catch {
        return geometry;
    }
}

function normalizeAngle(angle: number): number {
    let a = angle % 360;
    if (a < 0) a += 360;
    return a;
}

function shortestAngleDelta(from: number, to: number): number {
    let delta = normalizeAngle(to) - normalizeAngle(from);
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    return delta;
}

function getSmoothedCameraBearing(
    route: NavRoute | null,
    position: NavPosition | null,
    fallbackBearing: number,
    previousBearing: number,
    isMoving: boolean
): number {
    let targetBearing = fallbackBearing;

    if (route && position && route.geometry.length >= 2) {
        try {
            const line = turf.lineString(route.geometry.map(([lat, lng]) => [lng, lat]));
            const point = turf.point([position.lng, position.lat]);
            const snapped = turf.nearestPointOnLine(line, point, { units: 'meters' });
            const startDistance = snapped.properties.location ?? 0;
            const endDistance = Math.min(
                turf.length(line, { units: 'meters' }),
                startDistance + CAMERA_LOOKAHEAD_M
            );
            const aheadPoint = turf.along(line, endDistance, { units: 'meters' });
            const aheadBearing = turf.bearing(point, aheadPoint);
            if (!Number.isNaN(aheadBearing)) {
                const routeBearing = normalizeAngle(aheadBearing);
                const diffFromHeading = Math.abs(shortestAngleDelta(fallbackBearing, routeBearing));
                targetBearing = isMoving && diffFromHeading > 80 ? fallbackBearing : routeBearing;
            }
        } catch {
            targetBearing = fallbackBearing;
        }
    }

    const delta = shortestAngleDelta(previousBearing, targetBearing);
    const maxStep = isMoving ? 24 : 12;
    const limitedDelta = Math.max(-maxStep, Math.min(maxStep, delta));
    return normalizeAngle(previousBearing + limitedDelta);
}

function resolveNavigationBearing(
    routeBearing: number | null,
    gpsBearing: number,
    isMoving: boolean
): number {
    const gps = normalizeAngle(gpsBearing);
    if (!isMoving || routeBearing === null) return gps;
    const route = normalizeAngle(routeBearing);
    const delta = Math.abs(shortestAngleDelta(gps, route));
    if (delta > 50) return gps;
    return normalizeAngle(gps + shortestAngleDelta(gps, route) * 0.35);
}

// ── Component ──────────────────────────────────────────────────────────────────

export default function NavigationMap({
    position,
    bearing,
    isMoving,
    route,
    guidance,
    destination,
    isNavigating,
    isCalculatingRoute,
    getRouteBearing,
    getManeuverShortLabel,
    patrolProgress,
    dwellCountdown,
    gpsAccuracy,
    gpsStatus = 'searching',
    routeError = null,
    mapMode = 'street',
    assistidaMarkers,
    onAssistidaSelect,
    onRecenter,
    onManualInteraction,
    onRecalculateRoute,
}: NavigationMapProps) {
    const containerRef = useRef<HTMLDivElement>(null);
    const mapRef = useRef<maplibregl.Map | null>(null);
    const userMarkerRef = useRef<maplibregl.Marker | null>(null);
    const destMarkerRef = useRef<maplibregl.Marker | null>(null);
    const assistidaMarkersRef = useRef<Map<string, maplibregl.Marker>>(new Map());
    const isFollowingRef = useRef(true);
    const cameraBearingRef = useRef(normalizeAngle(bearing));
    const [isFollowing, setIsFollowing] = useState(true);
    const [isGuidanceExpanded, setIsGuidanceExpanded] = useState(true);
    const [isMinimized, setIsMinimized] = useState(false);
    const [badgePos, setBadgePos] = useState({ x: 74, y: 84 });
    const [manualBearing, setManualBearing] = useState<number | null>(null);
    const [viewportHeight, setViewportHeight] = useState<number>(() => (typeof window !== 'undefined' ? window.innerHeight : 800));
    const toggleMinimized = useCallback((val: boolean) => {
        setIsMinimized(val);
        // Se estiver expandindo, garantir que a janela caiba na tela
        if (!val) {
            setTimeout(() => {
                const width = badgeRef.current?.offsetWidth || 280;
                const height = badgeRef.current?.offsetHeight || 150;
                setBadgePos(prev => ({
                    x: Math.max(10, Math.min(window.innerWidth - width - 10, prev.x)),
                    y: Math.max(84, Math.min(window.innerHeight - height - 10, prev.y))
                }));
            }, 100);
        }
    }, [window.innerWidth, window.innerHeight]);

    // Garantir que o painel de navegação fique dentro da tela ao redimensionar/rotacionar
    useEffect(() => {
        const handleResize = () => {
            if (badgeRef.current) {
                const width = badgeRef.current.offsetWidth;
                const height = badgeRef.current.offsetHeight;
                setBadgePos(prev => ({
                    x: Math.max(10, Math.min(window.innerWidth - width - 10, prev.x)),
                    y: Math.max(84, Math.min(window.innerHeight - height - 10, prev.y))
                }));
            }
        };

        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);
    useEffect(() => {
        const handleViewportResize = () => setViewportHeight(window.innerHeight);
        window.addEventListener('resize', handleViewportResize);
        return () => window.removeEventListener('resize', handleViewportResize);
    }, []);
    const [isDragging, setIsDragging] = useState(false);
    const dragStartRef = useRef<{ x: number, y: number } | null>(null);
    const badgeRef = useRef<HTMLDivElement>(null);
    const isProgrammaticRef = useRef(false);
    const distanceToDestination = guidance?.distanceToDestination ?? null;
    const shouldShowRoute = distanceToDestination === null || distanceToDestination > 50;
    const isNearDestination = distanceToDestination !== null && distanceToDestination <= 50;
    const primaryStatusLabel =
        routeError ? 'SEM ROTA'
            : gpsStatus === 'error' ? 'GPS INDISP.'
                : gpsStatus === 'searching' ? 'LOCALIZANDO'
                    : gpsStatus === 'weak' ? 'GPS FRACO'
                        : isNearDestination ? 'NO LOCAL' : 'EM ROTA';
    const secondaryStatusLabel =
        routeError ? 'Sem conexão'
            : gpsStatus === 'error' ? 'Verifique o GPS'
                : gpsStatus === 'searching' ? 'Aguardando localização'
                    : gpsStatus === 'weak' ? 'Precisão reduzida'
                        : isNearDestination ? 'Dentro do raio' : isMoving ? 'Movendo' : 'Parado';
    const isSmallViewport = viewportHeight <= 720;
    const isMediumViewport = viewportHeight > 720 && viewportHeight <= 860;
    const navControlsBottomPx = isSmallViewport ? 132 : isMediumViewport ? 104 : 86;
    const recenterBottomPx = isSmallViewport ? 188 : isMediumViewport ? 154 : 132;

    // ── Initialize MapLibre GL ─────────────────────────────────────────────────

    useEffect(() => {
        if (!containerRef.current || mapRef.current) return;

        const initialCenter: [number, number] = position
            ? [position.lng, position.lat]
            : [-35.7350, -9.6658];

        const map = new maplibregl.Map({
            container: containerRef.current,
            style: {
                version: 8,
                sources: {
                    'osm': {
                        type: 'raster',
                        tiles: [
                            'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                        ],
                        tileSize: 256,
                        maxzoom: 21,
                        attribution: '&copy; OpenStreetMap contributors',
                    },
                    'satellite': {
                        type: 'raster',
                        tiles: [
                            'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
                        ],
                        tileSize: 256,
                        maxzoom: 21,
                        attribution: '&copy; Google',
                    },
                },
                layers: [
                    {
                        id: 'osm-layer',
                        type: 'raster',
                        source: 'osm',
                        minzoom: 0,
                        maxzoom: 21,
                    },
                    {
                        id: 'satellite-layer',
                        type: 'raster',
                        source: 'satellite',
                        minzoom: 0,
                        maxzoom: 21,
                        layout: {
                            visibility: mapMode === 'satellite' ? 'visible' : 'none',
                        },
                    },
                ],
            },
            center: initialCenter,
            zoom: NAV_ZOOM,
            pitch: NAV_PITCH,
            bearing: bearing,
            maxZoom: 21,
            minZoom: 5,
            attributionControl: false,
        });

        map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');

        map.on('load', () => {
            // Route source and layers
            map.addSource('route', {
                type: 'geojson',
                data: { type: 'Feature', geometry: { type: 'LineString', coordinates: [] }, properties: {} },
            });

            // Route outline (white border)
            map.addLayer({
                id: 'route-outline',
                type: 'line',
                source: 'route',
                layout: { 'line-join': 'round', 'line-cap': 'round' },
                paint: {
                    'line-color': '#ffffff',
                    'line-width': 14,
                    'line-opacity': 0.95,
                },
            });

            // Route fill (blue)
            map.addLayer({
                id: 'route-line',
                type: 'line',
                source: 'route',
                layout: { 'line-join': 'round', 'line-cap': 'round' },
                paint: {
                    'line-color': '#7950f2',
                    'line-width': 8,
                    'line-opacity': 1,
                },
            });
        });

        // Detect user interaction to disable follow
        const handleInteraction = () => {
            if (isProgrammaticRef.current) return;
            if (isFollowingRef.current) {
                isFollowingRef.current = false;
                setIsFollowing(false);
                onManualInteraction?.();
            }
        };

        map.on('dragstart', handleInteraction);
        map.on('zoomstart', handleInteraction);
        map.on('pitchstart', handleInteraction);
        map.on('rotatestart', handleInteraction);

        mapRef.current = map;

        return () => {
            userMarkerRef.current?.remove();
            destMarkerRef.current?.remove();
            assistidaMarkersRef.current.forEach(m => m.remove());
            assistidaMarkersRef.current.clear();
            map.remove();
            mapRef.current = null;
        };
    }, []);

    useEffect(() => {
        const map = mapRef.current;
        if (!map || !map.isStyleLoaded()) return;

        const visibility = mapMode === 'satellite' ? 'visible' : 'none';
        if (map.getLayer('satellite-layer')) {
            map.setLayoutProperty('satellite-layer', 'visibility', visibility);
        }
    }, [mapMode]);

    // ── Update Route Line ──────────────────────────────────────────────────────

    useEffect(() => {
        const map = mapRef.current;
        if (!map || !map.isStyleLoaded()) return;

        const source = map.getSource('route') as maplibregl.GeoJSONSource | undefined;
        if (!source) return;

        if (shouldShowRoute && route && route.geometry.length >= 2) {
            const visibleGeometry = trimRouteAhead(route.geometry, position);
            const coordinates = visibleGeometry.map(([lat, lng]) => [lng, lat]);
            source.setData({
                type: 'Feature',
                geometry: { type: 'LineString', coordinates },
                properties: {},
            });
        } else {
            source.setData({
                type: 'Feature',
                geometry: { type: 'LineString', coordinates: [] },
                properties: {},
            });
        }
    }, [route, position, shouldShowRoute]);

    // ── Update User Marker ─────────────────────────────────────────────────────

    useEffect(() => {
        const map = mapRef.current;
        if (!map || !position) return;

        // Use route bearing when available for smoother navigation
        const routeBearing = typeof getRouteBearing === 'function' ? getRouteBearing() : null;
        const displayBearing = resolveNavigationBearing(routeBearing, bearing ?? 0, isMoving);

        if (!userMarkerRef.current) {
            // Inject giroflex keyframes once
            if (!document.getElementById('nav-giroflex-css')) {
                const style = document.createElement('style');
                style.id = 'nav-giroflex-css';
                style.textContent = `
                    @keyframes navGiroflex {
                        0%   { box-shadow: 0 0 0 0 rgba(239,68,68,0.7); }
                        25%  { box-shadow: 0 0 0 12px rgba(239,68,68,0.0); }
                        50%  { box-shadow: 0 0 0 0 rgba(59,130,246,0.7); }
                        75%  { box-shadow: 0 0 0 12px rgba(59,130,246,0.0); }
                        100% { box-shadow: 0 0 0 0 rgba(239,68,68,0.7); }
                    }
                    @keyframes navRingColor {
                        0%, 49.9%  { border-color: #ef4444; }
                        50%, 100%  { border-color: #3b82f6; }
                    }
                `;
                document.head.appendChild(style);
            }

            const el = document.createElement('div');
            el.className = 'nav-user-marker';
            el.style.zIndex = '40';
            el.style.pointerEvents = 'none';
            el.innerHTML = `
                <div style="
                    width: 90px; height: 90px;
                    display: flex; align-items: center; justify-content: center;
                    position: relative;
                ">
                    <div style="
                        position: absolute;
                        width: 66px; height: 66px;
                        border-radius: 50%;
                        border: 4px solid #ef4444;
                        animation: navGiroflex 1s infinite, navRingColor 1s infinite;
                        pointer-events: none;
                    "></div>
                    <svg width="48" height="48" viewBox="0 0 48 48" style="position: relative; z-index: 2; filter: drop-shadow(0 2px 8px rgba(0,0,0,0.5));">
                        <circle cx="24" cy="24" r="20" fill="#0f172a" stroke="#ffffff" stroke-width="3"/>
                        <path d="M24 9 L35 30 L24 25 L13 30 Z" fill="#ffffff"/>
                    </svg>
                </div>
            `;

            userMarkerRef.current = new maplibregl.Marker({
                element: el,
                rotationAlignment: 'map',
                pitchAlignment: 'map',
            })
                .setLngLat([position.lng, position.lat])
                .setRotation(displayBearing)
                .addTo(map);
        } else {
            userMarkerRef.current.setLngLat([position.lng, position.lat]);
            userMarkerRef.current.setRotation(displayBearing);
        }
    }, [position, bearing, getRouteBearing, isMoving]);

    // ── Update Destination Marker ──────────────────────────────────────────────

    useEffect(() => {
        const map = mapRef.current;
        if (!map) return;

        destMarkerRef.current?.remove();
        destMarkerRef.current = null;
    }, [destination]);

    // ── Update Assistida Markers ───────────────────────────────────────────────

    useEffect(() => {
        const map = mapRef.current;
        if (!map) return;

        const current = assistidaMarkersRef.current;
        const newIds = new Set((assistidaMarkers || []).map(m => m.id));

        // Remove stale markers
        current.forEach((marker, id) => {
            if (!newIds.has(id)) {
                marker.remove();
                current.delete(id);
            }
        });

        // Add/update markers
        (assistidaMarkers || []).forEach(m => {
            if (current.has(m.id)) {
                current.get(m.id)!.setLngLat([m.lng, m.lat]);
            } else {
                const el = document.createElement('div');
                const borderColor = m.isTarget ? '#f59f00' : m.isSos ? '#e03131' : m.status === 'valida' ? '#4c6ef5' : m.status === 'indeterminada' ? '#7950f2' : '#adb5bd';
                const pulse = m.isSos || m.isTarget;

                const safeFotoUrl = m.fotoUrl ? m.fotoUrl.replace(/['"><]/g, '') : '';
                const photoHtml = safeFotoUrl
                    ? `<div style="width:100%;height:100%;border-radius:50%;background:url('${safeFotoUrl}') center/cover;"></div>`
                    : `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="${borderColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>`;

                el.innerHTML = `
                    <div style="
                        display: flex; flex-direction: column; align-items: center;
                        pointer-events: auto;
                    ">
                        <div style="
                            position: relative;
                        ">
                            <div style="
                                width: 36px; height: 36px; border-radius: 50%;
                                border: 3px solid ${borderColor};
                                background: #f8f9fa;
                                box-shadow: 0 3px 10px rgba(0,0,0,0.35);
                                display: flex; align-items: center; justify-content: center;
                                overflow: hidden;
                                ${pulse ? 'animation: assistida-pulse 2s ease-in-out infinite;' : ''}
                            ">${photoHtml}</div>
                            ${m.isTarget ? '<div style="position:absolute;top:-4px;right:-4px;width:14px;height:14px;border-radius:50%;background:#f59f00;border:2px solid white;display:flex;align-items:center;justify-content:center;font-size:8px;">★</div>' : ''}
                        </div>
                    </div>
                `;

                // rotationAlignment 'viewport' keeps the icon always upright
                const marker = new maplibregl.Marker({ element: el, anchor: 'bottom', rotationAlignment: 'viewport' })
                    .setLngLat([m.lng, m.lat])
                    .addTo(map);
                el.style.cursor = 'pointer';
                el.addEventListener('click', (ev) => {
                    ev.stopPropagation();
                    onAssistidaSelect?.(m.id);
                });
                current.set(m.id, marker);
            }
        });
    }, [assistidaMarkers, onAssistidaSelect]);

    // ── Smooth Camera Follow ───────────────────────────────────────────────────

    useEffect(() => {
        const map = mapRef.current;
        if (!map || !position || !isFollowingRef.current) return;

        const routeBearing = getRouteBearing();
        const navBearing = resolveNavigationBearing(routeBearing, bearing, isMoving);
        const camBearing = getSmoothedCameraBearing(route, position, navBearing, cameraBearingRef.current, isMoving);
        cameraBearingRef.current = camBearing;
        const bearingToApply = manualBearing !== null ? manualBearing : camBearing;

        isProgrammaticRef.current = true;

        map.easeTo({
            center: [position.lng, position.lat],
            bearing: bearingToApply,
            pitch: isMoving ? NAV_PITCH : 45,
            zoom: isMoving ? NAV_ZOOM : 17.8,
            offset: [0, FOLLOW_OFFSET_Y],
            duration: FOLLOW_SPEED * 1000,
            easing: (t) => t * (2 - t), // easeOutQuad
        });

        // Reset programmatic flag after animation
        setTimeout(() => {
            isProgrammaticRef.current = false;
        }, FOLLOW_SPEED * 1000 + 50);

    }, [position, bearing, isMoving, getRouteBearing, route, manualBearing]);

    // ── Recenter ───────────────────────────────────────────────────────────────

    const handleRecenter = useCallback(() => {
        isFollowingRef.current = true;
        setIsFollowing(true);
        onRecenter?.();

        const map = mapRef.current;
        if (map && position) {
            const routeBearing = getRouteBearing();
            const navBearing = resolveNavigationBearing(routeBearing, bearing, true);
            const camBearing = getSmoothedCameraBearing(route, position, navBearing, cameraBearingRef.current, true);
            cameraBearingRef.current = camBearing;
            const bearingToApply = manualBearing !== null ? manualBearing : camBearing;

            isProgrammaticRef.current = true;
            map.easeTo({
                center: [position.lng, position.lat],
                bearing: bearingToApply,
                pitch: NAV_PITCH,
                zoom: NAV_ZOOM,
                offset: [0, FOLLOW_OFFSET_Y],
                duration: 600,
            });
            setTimeout(() => { isProgrammaticRef.current = false; }, 700);
        }
    }, [position, bearing, getRouteBearing, onRecenter, route, isMoving, manualBearing]);

    const rotateBy = useCallback((deltaDeg: number) => {
        const map = mapRef.current;
        if (!map) return;
        const base = manualBearing !== null ? manualBearing : map.getBearing();
        const next = normalizeAngle(base + deltaDeg);
        setManualBearing(next);

        isProgrammaticRef.current = true;
        map.easeTo({ bearing: next, duration: 220 });
        setTimeout(() => { isProgrammaticRef.current = false; }, 260);
    }, [manualBearing]);

    const resetToAutoBearing = useCallback(() => {
        setManualBearing(null);
        const map = mapRef.current;
        if (!map || !position) return;

        const routeBearing = getRouteBearing();
        const navBearing = resolveNavigationBearing(routeBearing, bearing, isMoving);
        const camBearing = getSmoothedCameraBearing(route, position, navBearing, cameraBearingRef.current, isMoving);
        cameraBearingRef.current = camBearing;

        isProgrammaticRef.current = true;
        map.easeTo({ bearing: camBearing, duration: 220 });
        setTimeout(() => { isProgrammaticRef.current = false; }, 260);
    }, [position, bearing, getRouteBearing, route, isMoving]);

    const handleDragStart = (e: React.MouseEvent | React.TouchEvent) => {
        const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
        const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
        dragStartRef.current = { x: clientX - badgePos.x, y: clientY - badgePos.y };
        setIsDragging(true);
    };

    const handleDragMove = useCallback((e: MouseEvent | TouchEvent) => {
        if (!isDragging || !dragStartRef.current) return;
        const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
        const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;

        let newX = clientX - dragStartRef.current.x;
        let newY = clientY - dragStartRef.current.y;

        // Bounds check
        const padding = 10;
        const width = badgeRef.current?.clientWidth || (isMinimized ? 60 : 280);
        const height = badgeRef.current?.clientHeight || (isMinimized ? 60 : 150);

        newX = Math.max(padding, Math.min(window.innerWidth - width - padding, newX));
        newY = Math.max(84, Math.min(window.innerHeight - height - padding, newY));

        setBadgePos({ x: newX, y: newY });
    }, [isDragging, isMinimized]);

    const handleDragEnd = useCallback(() => {
        setIsDragging(false);
        dragStartRef.current = null;
    }, []);

    useEffect(() => {
        if (isDragging) {
            window.addEventListener('mousemove', handleDragMove);
            window.addEventListener('mouseup', handleDragEnd);
            window.addEventListener('touchmove', handleDragMove);
            window.addEventListener('touchend', handleDragEnd);
        } else {
            window.removeEventListener('mousemove', handleDragMove);
            window.removeEventListener('mouseup', handleDragEnd);
            window.removeEventListener('touchmove', handleDragMove);
            window.removeEventListener('touchend', handleDragEnd);
        }
        return () => {
            window.removeEventListener('mousemove', handleDragMove);
            window.removeEventListener('mouseup', handleDragEnd);
            window.removeEventListener('touchmove', handleDragMove);
            window.removeEventListener('touchend', handleDragEnd);
        };
    }, [isDragging, handleDragMove, handleDragEnd]);

    // ── Format Helpers ─────────────────────────────────────────────────────────

    const formatDistance = (meters: number) => {
        if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
        return `${Math.round(meters)} m`;
    };

    function formatEta(seconds: number): string {
        if (seconds < 60) return '<1 min';
        const mins = Math.round(seconds / 60);
        return `${mins} min`;
    }

    function formatCountdown(ms: number): string {
        const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
        const minutes = Math.floor(totalSeconds / 60);
        const seconds = totalSeconds % 60;
        return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    }

    const getManeuverIcon = (type: string, modifier: string) => {
        const mod = (modifier || '').toLowerCase();
        if (mod.includes('left')) return '↰';
        if (mod.includes('right')) return '↱';
        if (type === 'roundabout' || type === 'rotary') return '↻';
        if (type === 'arrive') return '🏁';
        return '↑';
    };

    // ── Render ─────────────────────────────────────────────────────────────────

    return (
        <div style={{ position: 'relative', width: '100%', height: '100%' }}>
            {/* MapLibre GL container */}
            <div
                ref={containerRef}
                style={{
                    width: '100%',
                    height: '100%',
                    borderRadius: 0,
                }}
            />

            {/* ── Navigation HUD Overlay ────────────────────────────────────── */}

            {/* Top: Guidance Card / Minimized Icon */}
            {(isNavigating || isCalculatingRoute) && (
                <div
                    ref={badgeRef}
                    onMouseDown={handleDragStart}
                    onTouchStart={handleDragStart}
                    style={{
                        position: 'absolute',
                        top: badgePos.y,
                        left: badgePos.x,
                        zIndex: 100,
                        pointerEvents: 'auto',
                        cursor: isDragging ? 'grabbing' : 'grab',
                        transition: isDragging ? 'none' : 'all 0.15s ease-out',
                    }}
                >
                    {isMinimized ? (
                        <div
                            onClick={() => toggleMinimized(false)}
                            style={{
                                width: 52,
                                height: 52,
                                borderRadius: '50%',
                                background: 'linear-gradient(135deg, #4285F4, #2b6cb0)',
                                boxShadow: '0 4px 15px rgba(0,0,0,0.3)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: 'white',
                                border: '3px solid white',
                            }}
                        >
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                                <div style={{ fontSize: '1.2rem', fontWeight: 900 }}>{patrolProgress?.cycleNumber || 1}ª</div>
                                <div style={{ fontSize: '0.6rem', fontWeight: 800, marginTop: -3 }}>CICLO</div>
                            </div>
                            {isNearDestination && (
                                <div style={{
                                    position: 'absolute',
                                    top: -4, right: -4,
                                    width: 20, height: 20,
                                    borderRadius: '50%',
                                    background: '#ef4444',
                                    border: '2px solid white',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    fontSize: 10, fontWeight: 800
                                }}>!</div>
                            )}
                        </div>
                    ) : (
                        /* Main guidance card */
                        <div style={{
                            background: 'linear-gradient(165deg, rgba(255,255,255,0.97), rgba(245,248,255,0.95))',
                            borderRadius: 18,
                            padding: '0.65rem 0.9rem',
                            boxShadow: '0 8px 32px rgba(15,23,42,0.18), 0 2px 8px rgba(15,23,42,0.12)',
                            border: '1.5px solid rgba(66,133,244,0.3)',
                            backdropFilter: 'blur(12px)',
                            minWidth: 280,
                            maxWidth: 420,
                        }}>
                            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: -10, marginTop: -4, marginRight: -4 }}>
                                <button
                                    onMouseDown={(e) => e.stopPropagation()}
                                    onClick={(e) => { e.stopPropagation(); toggleMinimized(true); }}
                                    style={{
                                        background: 'rgba(0,0,0,0.05)', border: 'none', borderRadius: '50%',
                                        width: 24, height: 24, display: 'flex', alignItems: 'center', justifyContent: 'center',
                                        cursor: 'pointer', color: '#64748b'
                                    }}
                                >
                                    <Minus size={14} />
                                </button>
                            </div>
                            {!guidance ? (
                                <>
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6, gap: 8 }}>
                                        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                                            <span style={{
                                                fontSize: '0.65rem', fontWeight: 800,
                                                color: '#4285F4', background: 'rgba(66,133,244,0.12)',
                                                border: '1px solid #4285F4', borderRadius: 999,
                                                padding: '2px 8px', textTransform: 'uppercase', letterSpacing: '0.03em',
                                            }}>
                                                EM ROTA
                                            </span>
                                            <span style={{
                                                fontSize: '0.62rem', fontWeight: 700,
                                                color: '#4285F4',
                                                background: 'rgba(66,133,244,0.1)',
                                                borderRadius: 999, padding: '2px 7px',
                                                border: '1px solid rgba(66,133,244,0.25)',
                                            }}>
                                                Recalculando
                                            </span>
                                        </div>
                                        {gpsAccuracy !== null && gpsAccuracy !== undefined && (
                                            <span style={{ fontSize: '0.58rem', color: '#94a3b8', fontWeight: 700, whiteSpace: 'nowrap' }}>
                                                GPS ±{Math.round(gpsAccuracy)}m
                                            </span>
                                        )}
                                    </div>

                                    {patrolProgress && patrolProgress.total > 0 && (
                                        <div style={{
                                            display: 'flex', alignItems: 'center', gap: 6,
                                            fontSize: '0.72rem', color: '#475569', fontWeight: 700,
                                            marginBottom: 6,
                                            flexWrap: 'wrap',
                                        }}>
                                            <Navigation size={13} />
                                            Ciclo {patrolProgress.cycleNumber}: &nbsp;
                                            {patrolProgress.completed} / {patrolProgress.total}
                                        </div>
                                    )}

                                    <div style={{
                                        background: 'rgba(66,133,244,0.08)',
                                        borderRadius: 12,
                                        padding: '0.72rem 0.8rem',
                                        fontSize: '0.82rem',
                                        fontWeight: 700,
                                        color: '#1e293b',
                                    }}>
                                        Abrindo navegação para a próxima assistida...
                                    </div>

                                    {onRecalculateRoute && (routeError || isCalculatingRoute) && (
                                        <button
                                            onMouseDown={(e) => e.stopPropagation()}
                                            onClick={(e) => { e.stopPropagation(); onRecalculateRoute(); }}
                                            style={{
                                                marginTop: 10,
                                                width: '100%',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                gap: 8,
                                                background: routeError ? 'rgba(239,68,68,0.1)' : 'rgba(66,133,244,0.12)',
                                                color: routeError ? '#b91c1c' : '#1d4ed8',
                                                border: `1px solid ${routeError ? 'rgba(239,68,68,0.35)' : 'rgba(66,133,244,0.35)'}`,
                                                borderRadius: 12,
                                                padding: '0.6rem 0.75rem',
                                                fontSize: '0.8rem',
                                                fontWeight: 800,
                                                cursor: 'pointer',
                                            }}
                                        >
                                            <RefreshCw size={16} />
                                            Recalcular rota
                                        </button>
                                    )}
                                </>
                            ) : (
                                <>
                                    {/* Status chips row */}
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6, gap: 8 }}>
                                        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                                            <span style={{
                                                fontSize: '0.65rem', fontWeight: 800,
                                                color: isNearDestination ? '#0f766e' : '#4285F4',
                                                background: isNearDestination ? 'rgba(16,185,129,0.14)' : 'rgba(66,133,244,0.12)',
                                                border: `1px solid ${isNearDestination ? '#10b981' : '#4285F4'}`, borderRadius: 999,
                                                padding: '2px 8px', textTransform: 'uppercase', letterSpacing: '0.03em',
                                            }}>
                                                {isNearDestination ? 'NO LOCAL' : 'EM ROTA'}
                                            </span>
                                            <span style={{
                                                fontSize: '0.62rem', fontWeight: 700,
                                                color: isNearDestination ? '#0f766e' : isMoving ? '#22c55e' : '#94a3b8',
                                                background: isNearDestination ? 'rgba(16,185,129,0.1)' : isMoving ? 'rgba(34,197,94,0.1)' : 'rgba(148,163,184,0.14)',
                                                borderRadius: 999, padding: '2px 7px',
                                                border: `1px solid ${isNearDestination ? 'rgba(16,185,129,0.35)' : 'rgba(148,163,184,0.35)'}`,
                                            }}>
                                                {isNearDestination ? 'Dentro do raio' : isMoving ? 'Movendo' : 'Parado'}
                                            </span>
                                        </div>
                                        {gpsAccuracy !== null && gpsAccuracy !== undefined && (
                                            <span style={{ fontSize: '0.58rem', color: '#94a3b8', fontWeight: 700, whiteSpace: 'nowrap' }}>
                                                GPS ±{Math.round(gpsAccuracy)}m
                                            </span>
                                        )}
                                    </div>

                                    {/* Patrol progress */}
                                    {patrolProgress && patrolProgress.total > 0 && (
                                        <div style={{
                                            display: 'flex', alignItems: 'center', gap: 6,
                                            fontSize: '0.72rem', color: '#475569', fontWeight: 700,
                                            marginBottom: 6,
                                            flexWrap: 'wrap',
                                        }}>
                                            <Navigation size={13} />
                                            Ciclo {patrolProgress.cycleNumber}: &nbsp;
                                            {patrolProgress.completed} / {patrolProgress.total}
                                        </div>
                                    )}

                                    {/* Maneuver instruction */}
                                    <div
                                        onMouseDown={(e) => e.stopPropagation()}
                                        onClick={() => setIsGuidanceExpanded(!isGuidanceExpanded)}
                                        style={{
                                            background: isNearDestination ? 'rgba(16,185,129,0.08)' : 'rgba(66,133,244,0.08)',
                                            borderRadius: 12,
                                            padding: '0.52rem 0.68rem',
                                            cursor: 'pointer',
                                        }}
                                    >
                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1 }}>
                                                <span style={{ fontSize: '1.2rem', lineHeight: 1 }}>
                                                    {getManeuverIcon(guidance.maneuverType, guidance.maneuverModifier)}
                                                </span>
                                                <div style={{ flex: 1 }}>
                                                    <div style={{
                                                        fontSize: '0.82rem', fontWeight: 800, color: '#1e293b',
                                                        display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap',
                                                    }}>
                                                        <span style={{ color: isNearDestination ? '#0f766e' : '#4285F4' }}>
                                                            {isNearDestination ? 'Assistida no raio' : (guidance.roadName || 'Rota')}
                                                        </span>
                                                        <span style={{ fontSize: '0.75rem', color: isNearDestination ? '#0f766e' : '#4285F4', fontWeight: 700 }}>
                                                            {isNearDestination
                                                                ? 'Aguardando permanência para check-in'
                                                                : `${getManeuverShortLabel(guidance.instruction)} em ${formatDistance(guidance.distanceToManeuver)}`}
                                                        </span>
                                                    </div>
                                                </div>
                                            </div>
                                            {isGuidanceExpanded ? <ChevronUp size={14} color="#94a3b8" /> : <ChevronDown size={14} color="#94a3b8" />}
                                        </div>

                                        {isGuidanceExpanded && (
                                            <div style={{
                                                marginTop: 6,
                                                fontSize: '0.72rem', color: '#64748b', fontWeight: 600,
                                                display: 'flex', alignItems: 'center', gap: 4,
                                            }}>
                                                <Navigation size={12} />
                                                {isNearDestination ? 'Você está dentro do raio da assistida. Permaneça no local para concluir o check-in.' : guidance.instruction}
                                            </div>
                                        )}
                                    </div>

                                    {/* Distance + ETA bar */}
                                    <div style={{
                                        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                                        marginTop: 8, paddingTop: 6,
                                        borderTop: '1px solid rgba(148,163,184,0.2)',
                                    }}>
                                        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                                            <div style={{ textAlign: 'center' }}>
                                                <div style={{ fontSize: '0.9rem', fontWeight: 800, color: '#1e293b' }}>
                                                    {isNearDestination ? 'NO LOCAL' : formatDistance(guidance.distanceToDestination)}
                                                </div>
                                                <div style={{ fontSize: '0.58rem', color: '#94a3b8', fontWeight: 600 }}>
                                                    {isNearDestination ? 'STATUS' : 'DISTÂNCIA'}
                                                </div>
                                            </div>
                                            <div style={{ width: 1, height: 24, background: 'rgba(148,163,184,0.3)' }} />
                                            <div style={{ textAlign: 'center' }}>
                                                <div style={{ fontSize: '0.9rem', fontWeight: 800, color: '#1e293b' }}>
                                                    {isNearDestination && dwellCountdown ? formatCountdown(dwellCountdown.remainingMs) : isNearDestination ? 'Check-in' : formatEta(guidance.etaSeconds)}
                                                </div>
                                                <div style={{ fontSize: '0.58rem', color: '#94a3b8', fontWeight: 600 }}>
                                                    {isNearDestination ? 'CONTADOR' : 'CHEGADA'}
                                                </div>
                                            </div>
                                        </div>
                                        {destination && (
                                            <div style={{
                                                fontSize: '0.68rem', fontWeight: 700, color: '#475569',
                                                maxWidth: 120, textAlign: 'right',
                                                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                                            }}>
                                                {destination.name}
                                            </div>
                                        )}
                                    </div>
                                </>
                            )}
                        </div>
                    )}
                </div>
            )}

            {/* Calculating route indicator */}
            {isCalculatingRoute && (
                <div style={{
                    position: 'absolute',
                    top: '50%', left: '50%',
                    transform: 'translate(-50%, -50%)',
                    zIndex: 10,
                    background: 'rgba(255,255,255,0.95)',
                    borderRadius: 16,
                    padding: '1rem 1.5rem',
                    boxShadow: '0 8px 24px rgba(0,0,0,0.2)',
                    display: 'flex', alignItems: 'center', gap: 10,
                    fontWeight: 700, fontSize: '0.85rem', color: '#475569',
                }}>
                    <div style={{
                        width: 20, height: 20,
                        border: '3px solid #4285F4',
                        borderTopColor: 'transparent',
                        borderRadius: '50%',
                        animation: 'spin 0.8s linear infinite',
                    }} />
                    Calculando rota...
                </div>
            )}

            {/* Recenter button */}
            {!isFollowing && isNavigating && (
                <button
                    onClick={handleRecenter}
                    style={{
                        position: 'absolute',
                        bottom: `calc(env(safe-area-inset-bottom, 0px) + ${recenterBottomPx}px)`,
                        left: '50%',
                        transform: 'translateX(-50%)',
                        zIndex: 10,
                        background: 'linear-gradient(135deg, #4285F4, #3b78e7)',
                        color: 'white',
                        border: 'none',
                        borderRadius: 28,
                        padding: '10px 22px',
                        fontWeight: 800,
                        fontSize: '0.82rem',
                        display: 'flex', alignItems: 'center', gap: 8,
                        boxShadow: '0 6px 20px rgba(66,133,244,0.4)',
                        cursor: 'pointer',
                    }}
                >
                    <LocateFixed size={18} />
                    Recentralizar
                </button>
            )}

            {isNavigating && (
                <div style={{
                    position: 'absolute',
                    bottom: `calc(env(safe-area-inset-bottom, 0px) + ${navControlsBottomPx}px)`,
                    right: 18,
                    zIndex: 10,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                    pointerEvents: 'auto',
                }}>
                    <button
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => { e.stopPropagation(); rotateBy(-15); }}
                        style={{
                            width: 44, height: 44,
                            borderRadius: 14,
                            border: '1px solid rgba(255,255,255,0.35)',
                            background: 'rgba(15,23,42,0.65)',
                            color: 'white',
                            boxShadow: '0 10px 28px rgba(0,0,0,0.35)',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            cursor: 'pointer',
                            backdropFilter: 'blur(10px)',
                        }}
                        title="Girar para a esquerda"
                    >
                        <RotateCcw size={18} />
                    </button>

                    <button
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => { e.stopPropagation(); rotateBy(15); }}
                        style={{
                            width: 44, height: 44,
                            borderRadius: 14,
                            border: '1px solid rgba(255,255,255,0.35)',
                            background: 'rgba(15,23,42,0.65)',
                            color: 'white',
                            boxShadow: '0 10px 28px rgba(0,0,0,0.35)',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            cursor: 'pointer',
                            backdropFilter: 'blur(10px)',
                        }}
                        title="Girar para a direita"
                    >
                        <RotateCw size={18} />
                    </button>

                    <button
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => { e.stopPropagation(); resetToAutoBearing(); }}
                        style={{
                            width: 44, height: 44,
                            borderRadius: 14,
                            border: '1px solid rgba(255,255,255,0.35)',
                            background: manualBearing !== null ? 'rgba(66,133,244,0.6)' : 'rgba(15,23,42,0.65)',
                            color: 'white',
                            boxShadow: '0 10px 28px rgba(0,0,0,0.35)',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            cursor: 'pointer',
                            backdropFilter: 'blur(10px)',
                        }}
                        title="Voltar rotação automática"
                    >
                        <Compass size={18} />
                    </button>
                </div>
            )}

            {/* Inline style for animations */}
            <style>{`
                @keyframes spin {
                    to { transform: rotate(360deg); }
                }
                @keyframes assistida-pulse {
                    0%, 100% { box-shadow: 0 3px 10px rgba(0,0,0,0.35); }
                    50% { box-shadow: 0 0 18px 4px rgba(245,159,0,0.5); }
                }
                .nav-user-marker {
                    cursor: default !important;
                }
                .maplibregl-ctrl-attrib {
                    font-size: 9px !important;
                    background: rgba(255,255,255,0.5) !important;
                }
            `}</style>
        </div>
    );
}
