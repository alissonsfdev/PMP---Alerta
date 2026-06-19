import { useEffect, useRef, useCallback, forwardRef, useImperativeHandle, useMemo } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { FleetMapProps, FleetMapHandle, FleetAssistida, FleetViatura, FleetSos, FleetRoute, FleetPostoFixo } from './types';
import {
    INTERP_DURATION_MS, POSITION_THROTTLE_MS, BATCH_FLUSH_MS,
    CLUSTER_RADIUS, CLUSTER_MAX_ZOOM,
    ZOOM_SHOW_LABELS, ZOOM_SHOW_INDIVIDUAL,
    ROUTE_SIMPLIFY_TOLERANCE,
    COLORS, OSM_TILES, SATELLITE_TILES,
    SOURCES, LAYERS,
} from './constants';

// ── Geometry Simplification (Ramer-Douglas-Peucker) ─────────────────────────

function perpendicularDistance(point: [number, number], lineStart: [number, number], lineEnd: [number, number]): number {
    const dx = lineEnd[0] - lineStart[0];
    const dy = lineEnd[1] - lineStart[1];
    const mag = Math.sqrt(dx * dx + dy * dy);
    if (mag === 0) return Math.sqrt((point[0] - lineStart[0]) ** 2 + (point[1] - lineStart[1]) ** 2);
    const u = ((point[0] - lineStart[0]) * dx + (point[1] - lineStart[1]) * dy) / (mag * mag);
    const closestX = lineStart[0] + u * dx;
    const closestY = lineStart[1] + u * dy;
    return Math.sqrt((point[0] - closestX) ** 2 + (point[1] - closestY) ** 2);
}

function simplifyLine(points: [number, number][], tolerance: number): [number, number][] {
    if (points.length <= 2) return points;
    let maxDist = 0;
    let maxIdx = 0;
    for (let i = 1; i < points.length - 1; i++) {
        const d = perpendicularDistance(points[i], points[0], points[points.length - 1]);
        if (d > maxDist) { maxDist = d; maxIdx = i; }
    }
    if (maxDist > tolerance) {
        const left = simplifyLine(points.slice(0, maxIdx + 1), tolerance);
        const right = simplifyLine(points.slice(maxIdx), tolerance);
        return [...left.slice(0, -1), ...right];
    }
    return [points[0], points[points.length - 1]];
}

// ── Interpolation Helper ────────────────────────────────────────────────────

function lerp(a: number, b: number, t: number): number {
    return a + (b - a) * t;
}

function lerpAngle(a: number, b: number, t: number): number {
    const delta = ((b - a) % 360 + 540) % 360 - 180;
    return a + delta * t;
}

function applyMetersOffset(lat: number, lng: number, eastMeters: number, northMeters: number): { lat: number; lng: number } {
    const latRad = lat * (Math.PI / 180);
    const metersPerDegLat = 111320;
    const metersPerDegLng = Math.max(111320 * Math.cos(latRad), 1e-6);
    return {
        lat: lat + (northMeters / metersPerDegLat),
        lng: lng + (eastMeters / metersPerDegLng),
    };
}

function spreadMarkerPositions(seeds: Array<{ key: string; lat: number; lng: number }>): Map<string, { lat: number; lng: number }> {
    const buckets = new Map<string, Array<{ key: string; lat: number; lng: number }>>();

    for (const seed of seeds) {
        const bucketKey = `${seed.lat.toFixed(5)}:${seed.lng.toFixed(5)}`;
        const bucket = buckets.get(bucketKey);
        if (bucket) {
            bucket.push(seed);
        } else {
            buckets.set(bucketKey, [seed]);
        }
    }

    const result = new Map<string, { lat: number; lng: number }>();

    for (const group of buckets.values()) {
        if (group.length === 1) {
            const only = group[0];
            result.set(only.key, { lat: only.lat, lng: only.lng });
            continue;
        }

        group.sort((a, b) => a.key.localeCompare(b.key));
        const pointsPerRing = 8;

        group.forEach((point, index) => {
            const ring = Math.floor(index / pointsPerRing);
            const indexInRing = index % pointsPerRing;
            const countInRing = Math.min(pointsPerRing, group.length - ring * pointsPerRing);
            const angle = (2 * Math.PI * indexInRing) / countInRing;
            const radiusMeters = 8 + ring * 4;
            const east = Math.cos(angle) * radiusMeters;
            const north = Math.sin(angle) * radiusMeters;
            result.set(point.key, applyMetersOffset(point.lat, point.lng, east, north));
        });
    }

    return result;
}

// ── GeoJSON Builders ────────────────────────────────────────────────────────

function buildAssistidasGeoJSON(items: FleetAssistida[]): GeoJSON.FeatureCollection {
    const validItems = items.filter((a) => Number.isFinite(a.lat) && Number.isFinite(a.lng) && !(a.lat === 0 && a.lng === 0));
    return {
        type: 'FeatureCollection',
        features: validItems.map(a => ({
            type: 'Feature' as const,
            geometry: { type: 'Point' as const, coordinates: [a.lng, a.lat] },
            properties: {
                id: a.id,
                name: a.name,
                status: a.status,
                isSos: a.isSos ? 1 : 0,
                isTarget: a.isTarget ? 1 : 0,
                isVisited: a.isVisited ? 1 : 0,
                isInactive: a.isInactive ? 1 : 0,
                fotoUrl: a.fotoUrl || '',
                markerColor: a.isSos ? COLORS.sosActive
                    : a.isTarget ? COLORS.assistidaTarget
                    : a.status === 'valida' ? COLORS.assistidaValida
                    : a.status === 'indeterminada' ? COLORS.assistidaIndeterminada
                    : COLORS.assistidaVencida,
                iconName: a.isTarget
                    ? 'assistida-sunflower-target'
                    : a.status === 'valida'
                        ? 'assistida-sunflower-valida'
                        : a.status === 'indeterminada'
                            ? 'assistida-sunflower-indeterminada'
                            : 'assistida-sunflower-vencida',
            },
        })),
    };
}

function buildViaturasGeoJSON(items: FleetViatura[], now: number): GeoJSON.FeatureCollection {
    return {
        type: 'FeatureCollection',
        features: items.map(v => {
            let lat = v.lat, lng = v.lng, bearing = v.bearing;

            // Interpolate position if within animation window
            if (v._prevLat !== undefined && v._interpStart !== undefined) {
                const elapsed = now - v._interpStart;
                const t = Math.min(1, elapsed / INTERP_DURATION_MS);
                const eased = t * (2 - t); // easeOutQuad
                lat = lerp(v._prevLat!, v.lat, eased);
                lng = lerp(v._prevLng!, v.lng, eased);
                bearing = lerpAngle(v._prevBearing ?? v.bearing, v.bearing, eased);
            }

            return {
                type: 'Feature' as const,
                geometry: { type: 'Point' as const, coordinates: [lng, lat] },
                properties: {
                    id: v.id,
                    name: v.name,
                    bearing,
                    isPatrolling: v.isPatrolling ? 1 : 0,
                    speed: v.speed ?? 0,
                },
            };
        }),
    };
}

function buildSosGeoJSON(items: FleetSos[]): GeoJSON.FeatureCollection {
    return {
        type: 'FeatureCollection',
        features: items.map(s => ({
            type: 'Feature' as const,
            geometry: { type: 'Point' as const, coordinates: [s.lng, s.lat] },
            properties: { id: s.id, name: s.name, status: s.status },
        })),
    };
}

function buildPostosGeoJSON(items: FleetPostoFixo[]): GeoJSON.FeatureCollection {
    const validItems = items.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && !(p.lat === 0 && p.lng === 0));
    return {
        type: 'FeatureCollection',
        features: validItems.map(p => ({
            type: 'Feature' as const,
            geometry: { type: 'Point' as const, coordinates: [p.lng, p.lat] },
            properties: {
                id: p.id,
                name: p.name,
                tipo: p.tipo,
                isInactive: p.isInactive ? 1 : 0,
            },
        })),
    };
}

function drawSunflowerIcon(background: string): ImageData {
    const size = 72;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const c = size / 2;
    ctx.beginPath();
    ctx.arc(c, c, 31, 0, Math.PI * 2);
    ctx.fillStyle = background;
    ctx.fill();
    const petals = 14;
    for (let i = 0; i < petals; i++) {
        const angle = (2 * Math.PI * i) / petals;
        const x = c + Math.cos(angle) * 16;
        const y = c + Math.sin(angle) * 16;
        ctx.beginPath();
        ctx.ellipse(x, y, 7.8, 12.8, angle, 0, Math.PI * 2);
        ctx.fillStyle = i % 2 === 0 ? '#facc15' : '#f97316';
        ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(c, c, 11, 0, Math.PI * 2);
    ctx.fillStyle = '#7c2d12';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(c, c, 7.2, 0, Math.PI * 2);
    ctx.fillStyle = '#92400e';
    ctx.fill();
    return ctx.getImageData(0, 0, size, size);
}

function drawPostoIcon(tipo: FleetPostoFixo['tipo']): ImageData {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const c = size / 2;
    const bg =
        tipo === 'escola' ? '#2563eb'
            : tipo === 'hospital' ? '#dc2626'
                : tipo === 'posto_saude' ? '#16a34a'
                    : '#7c3aed';
    ctx.beginPath();
    ctx.arc(c, c, 20, 0, Math.PI * 2);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';

    if (tipo === 'hospital') {
        ctx.fillRect(c - 3, c - 10, 6, 20);
        ctx.fillRect(c - 10, c - 3, 20, 6);
    } else if (tipo === 'posto_saude') {
        ctx.fillRect(c - 3, c - 11, 6, 22);
        ctx.fillRect(c - 11, c - 3, 22, 6);
        ctx.beginPath();
        ctx.arc(c, c, 12, 0, Math.PI * 2);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.8;
        ctx.stroke();
    } else if (tipo === 'escola') {
        ctx.beginPath();
        ctx.moveTo(c - 12, c - 2);
        ctx.lineTo(c, c - 12);
        ctx.lineTo(c + 12, c - 2);
        ctx.closePath();
        ctx.fill();
        ctx.fillRect(c - 10, c - 2, 20, 12);
        ctx.clearRect(c - 2, c + 2, 4, 8);
    } else {
        ctx.fillRect(c - 12, c - 8, 24, 3);
        for (let i = -9; i <= 9; i += 6) {
            ctx.fillRect(c + i, c - 5, 2.8, 13);
        }
        ctx.fillRect(c - 14, c + 9, 28, 3);
    }

    return ctx.getImageData(0, 0, size, size);
}

function routeToGeoJSON(route: FleetRoute | null | undefined): GeoJSON.Feature {
    if (!route || route.geometry.length < 2) {
        return { type: 'Feature', geometry: { type: 'LineString', coordinates: [] }, properties: {} };
    }
    const simplified = simplifyLine(
        route.geometry.map(([lat, lng]) => [lng, lat] as [number, number]),
        ROUTE_SIMPLIFY_TOLERANCE,
    );
    return {
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: simplified },
        properties: { color: route.color || COLORS.routeActive },
    };
}

function emptyFC(): GeoJSON.FeatureCollection {
    return { type: 'FeatureCollection', features: [] };
}

function emptyLine(): GeoJSON.Feature {
    return { type: 'Feature', geometry: { type: 'LineString', coordinates: [] }, properties: {} };
}

// ── Component ───────────────────────────────────────────────────────────────

const FleetMap = forwardRef<FleetMapHandle, FleetMapProps>(function FleetMap({
    assistidas,
    postosFixos = [],
    viaturas,
    sosAlerts,
    activeRoute,
    traversedRoute,
    operatorPosition,
    mapMode = 'street',
    monitoringMode = false,
    clusterRadius = CLUSTER_RADIUS,
    initialCenter = [-35.7350, -9.6658],
    initialZoom = 14,
    isFullscreen = false,
    onAssistidaClick,
    onViaturaClick,
    onSosClick,
    onPostoClick,
    onMapClick,
    onZoomChange,
}, ref) {
    const containerRef = useRef<HTMLDivElement>(null);
    const mapRef = useRef<maplibregl.Map | null>(null);
    const layersReady = useRef(false);
    const animFrameRef = useRef<number>(0);

    // Callback refs — always current, avoids stale closures in map event handlers
    const onAssistidaClickRef = useRef(onAssistidaClick);
    const onViaturaClickRef = useRef(onViaturaClick);
    const onSosClickRef = useRef(onSosClick);
    const onPostoClickRef = useRef(onPostoClick);
    const onMapClickRef = useRef(onMapClick);
    const onZoomChangeRef = useRef(onZoomChange);
    onAssistidaClickRef.current = onAssistidaClick;
    onViaturaClickRef.current = onViaturaClick;
    onSosClickRef.current = onSosClick;
    onPostoClickRef.current = onPostoClick;
    onMapClickRef.current = onMapClick;
    onZoomChangeRef.current = onZoomChange;

    // Throttle refs
    const lastAssistidasUpdate = useRef(0);
    const pendingAssistidas = useRef<FleetAssistida[] | null>(null);
    const lastViaturasUpdate = useRef(0);
    const pendingViaturas = useRef<FleetViatura[] | null>(null);
    const batchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Previous viatura positions for interpolation
    const prevViaturasMap = useRef<Map<string, { lat: number; lng: number; bearing: number; ts: number }>>(new Map());

    const spreadPositions = useMemo(() => {
        const seeds: Array<{ key: string; lat: number; lng: number }> = [];

        for (const a of assistidas) {
            if (Number.isFinite(a.lat) && Number.isFinite(a.lng) && !(a.lat === 0 && a.lng === 0)) {
                seeds.push({ key: `assistida:${a.id}`, lat: a.lat, lng: a.lng });
            }
        }

        for (const v of viaturas) {
            if (Number.isFinite(v.lat) && Number.isFinite(v.lng) && !(v.lat === 0 && v.lng === 0)) {
                seeds.push({ key: `viatura:${v.id}`, lat: v.lat, lng: v.lng });
            }
        }

        for (const p of postosFixos) {
            if (Number.isFinite(p.lat) && Number.isFinite(p.lng) && !(p.lat === 0 && p.lng === 0)) {
                seeds.push({ key: `posto:${p.id}`, lat: p.lat, lng: p.lng });
            }
        }

        for (const s of sosAlerts) {
            if (Number.isFinite(s.lat) && Number.isFinite(s.lng) && !(s.lat === 0 && s.lng === 0)) {
                seeds.push({ key: `sos:${s.id}`, lat: s.lat, lng: s.lng });
            }
        }

        if (operatorPosition && Number.isFinite(operatorPosition.lat) && Number.isFinite(operatorPosition.lng)) {
            seeds.push({ key: 'operator:self', lat: operatorPosition.lat, lng: operatorPosition.lng });
        }

        return spreadMarkerPositions(seeds);
    }, [assistidas, postosFixos, viaturas, sosAlerts, operatorPosition]);

    const adjustedAssistidas = useMemo(
        () => assistidas.map((a) => {
            const adjusted = spreadPositions.get(`assistida:${a.id}`);
            if (!adjusted) return a;
            return { ...a, lat: adjusted.lat, lng: adjusted.lng };
        }),
        [assistidas, spreadPositions],
    );

    const adjustedViaturas = useMemo(
        () => viaturas.map((v) => {
            const adjusted = spreadPositions.get(`viatura:${v.id}`);
            if (!adjusted) return v;
            return { ...v, lat: adjusted.lat, lng: adjusted.lng };
        }),
        [viaturas, spreadPositions],
    );

    const adjustedPostosFixos = useMemo(
        () => postosFixos.map((p) => {
            const adjusted = spreadPositions.get(`posto:${p.id}`);
            if (!adjusted) return p;
            return { ...p, lat: adjusted.lat, lng: adjusted.lng };
        }),
        [postosFixos, spreadPositions],
    );

    const adjustedSosAlerts = useMemo(
        () => sosAlerts.map((s) => {
            const adjusted = spreadPositions.get(`sos:${s.id}`);
            if (!adjusted) return s;
            return { ...s, lat: adjusted.lat, lng: adjusted.lng };
        }),
        [sosAlerts, spreadPositions],
    );

    const adjustedOperatorPosition = useMemo(() => {
        if (!operatorPosition) return null;
        const adjusted = spreadPositions.get('operator:self');
        if (!adjusted) return operatorPosition;
        return { ...operatorPosition, lat: adjusted.lat, lng: adjusted.lng };
    }, [operatorPosition, spreadPositions]);

    // ── Imperative Handle ───────────────────────────────────────────────────

    useImperativeHandle(ref, () => ({
        flyTo(lat, lng, zoom) {
            mapRef.current?.flyTo({ center: [lng, lat], zoom: zoom ?? mapRef.current.getZoom(), duration: 800 });
        },
        fitBounds(markers, padding = 60) {
            if (!mapRef.current || markers.length === 0) return;
            const bounds = new maplibregl.LngLatBounds();
            markers.forEach(m => bounds.extend([m.lng, m.lat]));
            mapRef.current.fitBounds(bounds, { padding, maxZoom: 17, duration: 800 });
        },
        highlightMarker(_id) {
            // Future: animate selected marker
        },
        getZoom() {
            return mapRef.current?.getZoom() ?? initialZoom;
        },
        getCenter() {
            const c = mapRef.current?.getCenter();
            return c ? { lat: c.lat, lng: c.lng } : { lat: initialCenter[1], lng: initialCenter[0] };
        },
        getMapInstance() {
            return mapRef.current;
        },
    }));

    // ── Initialize Map ──────────────────────────────────────────────────────

    useEffect(() => {
        if (!containerRef.current || mapRef.current) return;

        const map = new maplibregl.Map({
            container: containerRef.current,
            style: {
                version: 8,
                sources: {
                    osm: {
                        type: 'raster',
                        tiles: [OSM_TILES],
                        tileSize: 256,
                        maxzoom: 19,
                        attribution: '&copy; OpenStreetMap contributors',
                    },
                    satellite: {
                        type: 'raster',
                        tiles: [SATELLITE_TILES],
                        tileSize: 256,
                        maxzoom: 21,
                        attribution: '&copy; Google',
                    },
                },
                layers: [
                    { id: 'osm-base', type: 'raster', source: 'osm', minzoom: 0, maxzoom: 21 },
                    {
                        id: 'satellite-base', type: 'raster', source: 'satellite',
                        minzoom: 0, maxzoom: 21,
                        layout: { visibility: mapMode === 'satellite' ? 'visible' : 'none' },
                    },
                ],
            },
            center: initialCenter as [number, number],
            zoom: initialZoom,
            maxZoom: 21,
            minZoom: 4,
            attributionControl: false,
        });

        map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
        map.addControl(new maplibregl.NavigationControl({ showCompass: true, showZoom: true }), 'bottom-right');

        map.on('load', () => {
            // ── Google Maps-style navigation arrow icon ──
            const navSize = 64;
            const navCanvas = document.createElement('canvas');
            navCanvas.width = navSize;
            navCanvas.height = navSize;
            const ctx = navCanvas.getContext('2d')!;
            const cx = navSize / 2;
            const cy = navSize / 2;
            const r = 22;

            // Black filled circle
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.fillStyle = '#0f172a';
            ctx.fill();

            // White border
            ctx.lineWidth = 3;
            ctx.strokeStyle = '#ffffff';
            ctx.stroke();

            // White arrow/chevron pointing UP
            ctx.beginPath();
            ctx.moveTo(cx, cy - 13);      // tip
            ctx.lineTo(cx + 10, cy + 8);  // bottom-right
            ctx.lineTo(cx, cy + 3);       // notch
            ctx.lineTo(cx - 10, cy + 8);  // bottom-left
            ctx.closePath();
            ctx.fillStyle = '#ffffff';
            ctx.fill();

            const imgData = ctx.getImageData(0, 0, navSize, navSize);
            map.addImage('nav-arrow', imgData, { pixelRatio: 2 });

            const flowerSize = 64;
            const flowerCanvas = document.createElement('canvas');
            flowerCanvas.width = flowerSize;
            flowerCanvas.height = flowerSize;
            const flowerCtx = flowerCanvas.getContext('2d')!;
            const flowerCenter = flowerSize / 2;
            const petals = 12;
            const petalDistance = 15;
            const petalRadius = 8;
            for (let i = 0; i < petals; i++) {
                const angle = (2 * Math.PI * i) / petals;
                const x = flowerCenter + Math.cos(angle) * petalDistance;
                const y = flowerCenter + Math.sin(angle) * petalDistance;
                flowerCtx.beginPath();
                flowerCtx.arc(x, y, petalRadius, 0, Math.PI * 2);
                flowerCtx.fillStyle = '#ffffff';
                flowerCtx.fill();
            }
            flowerCtx.beginPath();
            flowerCtx.arc(flowerCenter, flowerCenter, 9, 0, Math.PI * 2);
            flowerCtx.fillStyle = '#ffffff';
            flowerCtx.fill();
            const flowerData = flowerCtx.getImageData(0, 0, flowerSize, flowerSize);
            map.addImage('assistida-sunflower', flowerData, { pixelRatio: 2, sdf: true });
            map.addImage('assistida-sunflower-valida', drawSunflowerIcon(COLORS.assistidaValida), { pixelRatio: 2 });
            map.addImage('assistida-sunflower-indeterminada', drawSunflowerIcon(COLORS.assistidaIndeterminada), { pixelRatio: 2 });
            map.addImage('assistida-sunflower-vencida', drawSunflowerIcon(COLORS.assistidaVencida), { pixelRatio: 2 });
            map.addImage('assistida-sunflower-target', drawSunflowerIcon(COLORS.assistidaTarget), { pixelRatio: 2 });
            map.addImage('posto-escola', drawPostoIcon('escola'), { pixelRatio: 2 });
            map.addImage('posto-hospital', drawPostoIcon('hospital'), { pixelRatio: 2 });
            map.addImage('posto-saude', drawPostoIcon('posto_saude'), { pixelRatio: 2 });
            map.addImage('posto-publico', drawPostoIcon('predio_publico'), { pixelRatio: 2 });

            initSources(map);
            initLayers(map);
            layersReady.current = true;

            // ── Giroflex + target pulse animation ──
            let giroPhase = 0;
            let pulseGrow = true;
            let pulseRadius = 14;
            const animInterval = setInterval(() => {
                // Operator giroflex: red/blue ring
                giroPhase = (giroPhase + 1) % 2;
                if (map.getLayer(LAYERS.viaturas)) {
                    map.setPaintProperty(
                        LAYERS.viaturas,
                        'circle-stroke-color',
                        [
                            'case',
                            ['==', ['get', 'isPatrolling'], 1],
                            giroPhase === 0 ? '#ef4444' : '#3b82f6',
                            '#64748b',
                        ]
                    );
                }
                // Target assistida pulse: breathing ring
                if (map.getLayer(LAYERS.assistidasTargetPulse)) {
                    pulseRadius += pulseGrow ? 2 : -2;
                    if (pulseRadius >= 22) pulseGrow = false;
                    if (pulseRadius <= 14) pulseGrow = true;
                    map.setPaintProperty(LAYERS.assistidasTargetPulse, 'circle-radius', pulseRadius);
                    map.setPaintProperty(LAYERS.assistidasTargetPulse, 'circle-opacity', pulseGrow ? 0.3 : 0.5);
                }
            }, 400);

            map.on('remove', () => clearInterval(animInterval));

            // ── Click handlers — must be registered AFTER layers exist ──
            map.on('click', LAYERS.assistidasUnclustered, (e) => {
                const id = e.features?.[0]?.properties?.id;
                if (id) onAssistidaClickRef.current?.(id);
            });

            map.on('click', LAYERS.assistidasCluster, (e) => {
                const clusterId = e.features?.[0]?.properties?.cluster_id;
                const source = map.getSource(SOURCES.assistidas) as maplibregl.GeoJSONSource;
                if (source && clusterId !== undefined) {
                    (source as any).getClusterExpansionZoom(clusterId, (err: any, zoom: number) => {
                        if (err) return;
                        const coords = (e.features![0].geometry as GeoJSON.Point).coordinates;
                        map.easeTo({ center: coords as [number, number], zoom: zoom + 1, duration: 500 });
                    });
                }
            });

            map.on('click', LAYERS.viaturas, (e) => {
                const id = e.features?.[0]?.properties?.id;
                if (id) onViaturaClickRef.current?.(id);
            });

            map.on('click', LAYERS.sosIcon, (e) => {
                const id = e.features?.[0]?.properties?.id;
                if (id) onSosClickRef.current?.(id);
            });

            map.on('click', LAYERS.postosFixos, (e) => {
                const id = e.features?.[0]?.properties?.id;
                if (id) onPostoClickRef.current?.(id);
            });

            map.on('click', (e) => {
                const interactiveLayers = [LAYERS.assistidasUnclustered, LAYERS.assistidasCluster, LAYERS.viaturas, LAYERS.sosIcon, LAYERS.postosFixos]
                    .filter(l => map.getLayer(l));
                if (interactiveLayers.length === 0) { onMapClickRef.current?.(); return; }
                const features = map.queryRenderedFeatures(e.point, { layers: interactiveLayers });
                if (features.length === 0) onMapClickRef.current?.();
            });

            // Cursor changes
            for (const layer of [LAYERS.assistidasUnclustered, LAYERS.assistidasCluster, LAYERS.viaturas, LAYERS.sosIcon, LAYERS.postosFixos]) {
                map.on('mouseenter', layer, () => { map.getCanvas().style.cursor = 'pointer'; });
                map.on('mouseleave', layer, () => { map.getCanvas().style.cursor = ''; });
            }
        });

        map.on('zoomend', () => {
            onZoomChangeRef.current?.(map.getZoom());
        });

        mapRef.current = map;

        return () => {
            cancelAnimationFrame(animFrameRef.current);
            if (batchTimer.current) clearTimeout(batchTimer.current);
            map.remove();
            mapRef.current = null;
            layersReady.current = false;
        };
    }, []); // Mount once

    // ── Init Sources ────────────────────────────────────────────────────────

    function initSources(map: maplibregl.Map) {
        map.addSource(SOURCES.assistidas, {
            type: 'geojson',
            data: emptyFC(),
            cluster: true,
            clusterMaxZoom: CLUSTER_MAX_ZOOM,
            clusterRadius: clusterRadius,
            clusterProperties: {
                hasSos: ['max', ['get', 'isSos']],
                hasTarget: ['max', ['get', 'isTarget']],
                anyIndeterminada: ['max', ['case', ['==', ['get', 'status'], 'indeterminada'], 1, 0]],
                anyVencida: ['max', ['case', ['==', ['get', 'status'], 'vencida'], 1, 0]],
            },
        });

        map.addSource(SOURCES.postosFixos, { type: 'geojson', data: emptyFC() });
        map.addSource(SOURCES.viaturas, { type: 'geojson', data: emptyFC() });
        map.addSource(SOURCES.sos, { type: 'geojson', data: emptyFC() });
        map.addSource(SOURCES.routeActive, { type: 'geojson', data: emptyLine() });
        map.addSource(SOURCES.routeTraversed, { type: 'geojson', data: emptyLine() });
        map.addSource(SOURCES.operator, { type: 'geojson', data: emptyFC() });
    }

    // ── Init Layers ─────────────────────────────────────────────────────────

    function initLayers(map: maplibregl.Map) {
        // ── Route layers (bottom) ───────────────────────────────────────────

        map.addLayer({
            id: LAYERS.routeTraversedLine,
            type: 'line',
            source: SOURCES.routeTraversed,
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: { 'line-color': COLORS.routeTraversed, 'line-width': 6, 'line-opacity': 0.6 },
        });

        map.addLayer({
            id: LAYERS.routeActiveOutline,
            type: 'line',
            source: SOURCES.routeActive,
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: { 'line-color': COLORS.routeOutline, 'line-width': 14, 'line-opacity': 0.9 },
        });

        map.addLayer({
            id: LAYERS.routeActiveLine,
            type: 'line',
            source: SOURCES.routeActive,
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: { 'line-color': COLORS.routeActive, 'line-width': 8, 'line-opacity': 1 },
        });

        // ── Assistidas: Clusters ────────────────────────────────────────────

        map.addLayer({
            id: LAYERS.assistidasCluster,
            type: 'circle',
            source: SOURCES.assistidas,
            filter: ['has', 'point_count'],
            paint: {
                'circle-color': [
                    'case',
                    ['==', ['get', 'hasSos'], 1], COLORS.sosActive,
                    ['==', ['get', 'hasTarget'], 1], COLORS.assistidaTarget,
                    ['==', ['get', 'anyIndeterminada'], 1], COLORS.assistidaIndeterminada,
                    ['==', ['get', 'anyVencida'], 1], COLORS.assistidaVencida,
                    COLORS.clusterBg,
                ],
                'circle-radius': ['step', ['get', 'point_count'], 18, 10, 24, 50, 32],
                'circle-stroke-width': 3,
                'circle-stroke-color': '#ffffff',
            },
        });

        map.addLayer({
            id: LAYERS.assistidasClusterCount,
            type: 'symbol',
            source: SOURCES.assistidas,
            filter: ['has', 'point_count'],
            layout: {
                'text-field': '{point_count_abbreviated}',
                'text-font': ['Open Sans Bold', 'Arial Unicode MS Bold'],
                'text-size': 13,
                'text-allow-overlap': true,
            },
            paint: {
                'text-color': COLORS.clusterText,
                'text-halo-color': '#000000',
                'text-halo-width': 1.25,
            },
        });

        // ── Assistidas: Target pulse ring ────────────────────────────────────

        map.addLayer({
            id: LAYERS.assistidasTargetPulse,
            type: 'circle',
            source: SOURCES.assistidas,
            filter: ['all', ['!', ['has', 'point_count']], ['==', ['get', 'isTarget'], 1]],
            paint: {
                'circle-radius': 18,
                'circle-color': '#f59f00',
                'circle-opacity': 0.4,
                'circle-stroke-width': 0,
            },
        });

        // ── Assistidas: Individual markers ──────────────────────────────────

        map.addLayer({
            id: LAYERS.assistidasUnclustered,
            type: 'symbol',
            source: SOURCES.assistidas,
            filter: ['!', ['has', 'point_count']],
            layout: {
                'icon-image': ['coalesce', ['get', 'iconName'], 'assistida-sunflower-valida'],
                'icon-size': [
                    'case',
                    ['==', ['get', 'isTarget'], 1], 0.95,
                    ['==', ['get', 'isSos'], 1], 0.95,
                    0.78,
                ],
                'icon-allow-overlap': true,
                'icon-ignore-placement': true,
                'icon-padding': 2,
            },
            paint: {
                'icon-opacity': [
                    'case',
                    ['==', ['get', 'isInactive'], 1], 0.4,
                    1,
                ],
            },
        });

        map.addLayer({
            id: LAYERS.assistidasLabel,
            type: 'symbol',
            source: SOURCES.assistidas,
            filter: ['!', ['has', 'point_count']],
            minzoom: ZOOM_SHOW_LABELS,
            layout: {
                'text-field': ['get', 'name'],
                'text-font': ['Open Sans Semibold', 'Arial Unicode MS Bold'],
                'text-size': 11,
                'text-offset': [0, 1.5],
                'text-anchor': 'top',
                'text-max-width': 10,
                'text-optional': true,
            },
            paint: {
                'text-color': '#1e293b',
                'text-halo-color': '#ffffff',
                'text-halo-width': 1.5,
            },
        });

        // ── SOS Markers ─────────────────────────────────────────────────────

        map.addLayer({
            id: LAYERS.postosFixos,
            type: 'symbol',
            source: SOURCES.postosFixos,
            layout: {
                'icon-image': [
                    'match',
                    ['get', 'tipo'],
                    'escola', 'posto-escola',
                    'hospital', 'posto-hospital',
                    'posto_saude', 'posto-saude',
                    'posto-publico',
                ],
                'icon-size': 0.78,
                'icon-allow-overlap': true,
                'icon-ignore-placement': true,
                'icon-padding': 2,
            },
            paint: {
                'icon-opacity': [
                    'case',
                    ['==', ['get', 'isInactive'], 1], 0.4,
                    1,
                ],
            },
        });

        map.addLayer({
            id: LAYERS.postosFixosLabel,
            type: 'symbol',
            source: SOURCES.postosFixos,
            minzoom: ZOOM_SHOW_LABELS,
            layout: {
                'text-field': ['get', 'name'],
                'text-font': ['Open Sans Semibold', 'Arial Unicode MS Bold'],
                'text-size': 11,
                'text-offset': [0, 1.5],
                'text-anchor': 'top',
                'text-max-width': 10,
                'text-optional': true,
            },
            paint: {
                'text-color': '#1e293b',
                'text-halo-color': '#ffffff',
                'text-halo-width': 1.5,
            },
        });

        map.addLayer({
            id: LAYERS.sosPulse,
            type: 'circle',
            source: SOURCES.sos,
            paint: {
                'circle-radius': 25,
                'circle-color': COLORS.sosActive,
                'circle-opacity': 0.25,
                'circle-stroke-width': 0,
            },
        });

        map.addLayer({
            id: LAYERS.sosIcon,
            type: 'circle',
            source: SOURCES.sos,
            paint: {
                'circle-radius': 10,
                'circle-color': COLORS.sosActive,
                'circle-stroke-width': 3,
                'circle-stroke-color': '#ffffff',
            },
        });

        // ── Viatura markers (giroflex pulse + black dot + name) ─────────────

        map.addLayer({
            id: LAYERS.viaturas,
            type: 'circle',
            source: SOURCES.viaturas,
            paint: {
                'circle-radius': 8,
                'circle-color': '#0f172a',
                'circle-opacity': [
                    'case',
                    ['==', ['get', 'isPatrolling'], 1], 1,
                    0.75,
                ],
                'circle-stroke-width': [
                    'case',
                    ['==', ['get', 'isPatrolling'], 1], 3,
                    2,
                ],
                'circle-stroke-color': [
                    'case',
                    ['==', ['get', 'isPatrolling'], 1], '#3b82f6',
                    '#64748b',
                ],
                'circle-stroke-opacity': [
                    'case',
                    ['==', ['get', 'isPatrolling'], 1], 0.95,
                    0.4,
                ],
            },
        });

        map.addLayer({
            id: LAYERS.viaturasLabel,
            type: 'symbol',
            source: SOURCES.viaturas,
            layout: {
                'text-field': ['get', 'name'],
                'text-font': ['Open Sans Bold', 'Arial Unicode MS Bold'],
                'text-size': 12,
                'text-offset': [0, 1.6],
                'text-anchor': 'top',
                'text-max-width': 10,
                'text-allow-overlap': true,
            },
            paint: {
                'text-color': '#0f172a',
                'text-halo-color': '#ffffff',
                'text-halo-width': 2,
            },
        });

        // ── Operator navigation arrow (top) — Google Maps style ─────────────

        map.addLayer({
            id: LAYERS.operatorDot,
            type: 'symbol',
            source: SOURCES.operator,
            layout: {
                'icon-image': 'nav-arrow',
                'icon-size': 1,
                'icon-rotate': ['get', 'bearing'],
                'icon-rotation-alignment': 'map',
                'icon-allow-overlap': true,
                'icon-ignore-placement': true,
            },
        });
    }

    // ── Resize observer — fixes black bar when container size changes ──────

    useEffect(() => {
        const container = containerRef.current;
        const map = mapRef.current;
        if (!container || !map) return;

        const ro = new ResizeObserver(() => {
            map.resize();
        });
        ro.observe(container);

        // Also resize immediately in case mount size differs
        setTimeout(() => map.resize(), 100);

        return () => ro.disconnect();
    }, []);

    // Resize on fullscreen toggle
    useEffect(() => {
        setTimeout(() => mapRef.current?.resize(), 50);
    }, [isFullscreen]);

    // ── Satellite toggle ────────────────────────────────────────────────────

    useEffect(() => {
        const map = mapRef.current;
        if (!map || !map.isStyleLoaded()) return;
        if (map.getLayer('satellite-base')) {
            map.setLayoutProperty('satellite-base', 'visibility', mapMode === 'satellite' ? 'visible' : 'none');
        }

        const isSat = mapMode === 'satellite';
        const labelText = isSat ? '#ffffff' : '#0f172a';
        const labelHalo = isSat ? '#000000' : '#ffffff';
        const labelHaloWidth = isSat ? 2.2 : 1.8;

        if (map.getLayer(LAYERS.assistidasLabel)) {
            map.setPaintProperty(LAYERS.assistidasLabel, 'text-color', labelText);
            map.setPaintProperty(LAYERS.assistidasLabel, 'text-halo-color', labelHalo);
            map.setPaintProperty(LAYERS.assistidasLabel, 'text-halo-width', isSat ? 2 : 1.5);
        }

        if (map.getLayer(LAYERS.viaturasLabel)) {
            map.setPaintProperty(LAYERS.viaturasLabel, 'text-color', labelText);
            map.setPaintProperty(LAYERS.viaturasLabel, 'text-halo-color', labelHalo);
            map.setPaintProperty(LAYERS.viaturasLabel, 'text-halo-width', labelHaloWidth);
        }

        if (map.getLayer(LAYERS.postosFixosLabel)) {
            map.setPaintProperty(LAYERS.postosFixosLabel, 'text-color', labelText);
            map.setPaintProperty(LAYERS.postosFixosLabel, 'text-halo-color', labelHalo);
            map.setPaintProperty(LAYERS.postosFixosLabel, 'text-halo-width', isSat ? 2 : 1.5);
        }

        if (map.getLayer(LAYERS.assistidasClusterCount)) {
            map.setPaintProperty(LAYERS.assistidasClusterCount, 'text-color', isSat ? '#ffffff' : COLORS.clusterText);
            map.setPaintProperty(LAYERS.assistidasClusterCount, 'text-halo-color', labelHalo);
            map.setPaintProperty(LAYERS.assistidasClusterCount, 'text-halo-width', isSat ? 1.8 : 1.25);
        }

        if (map.getLayer(LAYERS.routeActiveOutline)) {
            map.setPaintProperty(LAYERS.routeActiveOutline, 'line-color', isSat ? '#000000' : COLORS.routeOutline);
            map.setPaintProperty(LAYERS.routeActiveOutline, 'line-opacity', isSat ? 0.75 : 0.9);
        }
    }, [mapMode]);

    // ── Update Assistidas (throttled) ───────────────────────────────────────

    const flushAssistidas = useCallback(() => {
        const map = mapRef.current;
        if (!map || !layersReady.current || !pendingAssistidas.current) return;
        const src = map.getSource(SOURCES.assistidas) as maplibregl.GeoJSONSource | undefined;
        if (src) {
            src.setData(buildAssistidasGeoJSON(pendingAssistidas.current));
        }
        pendingAssistidas.current = null;
        lastAssistidasUpdate.current = performance.now();
    }, []);

    useEffect(() => {
        pendingAssistidas.current = adjustedAssistidas;
        const now = performance.now();
        const elapsed = now - lastAssistidasUpdate.current;
        if (elapsed >= POSITION_THROTTLE_MS) {
            flushAssistidas();
        } else {
            if (batchTimer.current) clearTimeout(batchTimer.current);
            batchTimer.current = setTimeout(flushAssistidas, POSITION_THROTTLE_MS - elapsed);
        }
    }, [adjustedAssistidas, flushAssistidas]);

    // ── Update Viaturas (with interpolation) ────────────────────────────────

    useEffect(() => {
        const now = performance.now();
        const prev = prevViaturasMap.current;

        // Prepare interpolation data
        const enriched: FleetViatura[] = adjustedViaturas.map(v => {
            const old = prev.get(v.id);
            if (old && (old.lat !== v.lat || old.lng !== v.lng)) {
                return {
                    ...v,
                    _prevLat: old.lat,
                    _prevLng: old.lng,
                    _prevBearing: old.bearing,
                    _interpStart: now,
                };
            }
            return v;
        });

        // Store current positions
        adjustedViaturas.forEach(v => {
            prev.set(v.id, { lat: v.lat, lng: v.lng, bearing: v.bearing, ts: now });
        });

        // Clean stale entries
        for (const [id] of prev) {
            if (!adjustedViaturas.find(v => v.id === id)) prev.delete(id);
        }

        pendingViaturas.current = enriched;

        const map = mapRef.current;
        if (map && layersReady.current) {
            const src = map.getSource(SOURCES.viaturas) as maplibregl.GeoJSONSource | undefined;
            if (src) {
                src.setData(buildViaturasGeoJSON(enriched, now));
            }
        }

        // Start animation loop if not running
        if (!animFrameRef.current) {
            startAnimLoop();
        }
    }, [adjustedViaturas]);

    const startAnimLoop = useCallback(() => {
        const tick = () => {
            const map = mapRef.current;
            if (!map || !layersReady.current) {
                animFrameRef.current = requestAnimationFrame(tick);
                return;
            }

            const items = pendingViaturas.current;
            if (items) {
                const now = performance.now();
                const src = map.getSource(SOURCES.viaturas) as maplibregl.GeoJSONSource | undefined;
                if (src) {
                    src.setData(buildViaturasGeoJSON(items, now));
                }

                // Check if any viatura still animating
                const stillAnimating = items.some(v =>
                    v._interpStart !== undefined && (now - v._interpStart) < INTERP_DURATION_MS
                );

                if (stillAnimating) {
                    animFrameRef.current = requestAnimationFrame(tick);
                    return;
                }
            }

            // No more animations, stop loop
            animFrameRef.current = 0;
        };

        animFrameRef.current = requestAnimationFrame(tick);
    }, []);

    // ── Update SOS ──────────────────────────────────────────────────────────

    useEffect(() => {
        const map = mapRef.current;
        if (!map || !layersReady.current) return;
        const src = map.getSource(SOURCES.sos) as maplibregl.GeoJSONSource | undefined;
        if (src) src.setData(buildSosGeoJSON(adjustedSosAlerts));
    }, [adjustedSosAlerts]);

    useEffect(() => {
        const map = mapRef.current;
        if (!map || !layersReady.current) return;
        const src = map.getSource(SOURCES.postosFixos) as maplibregl.GeoJSONSource | undefined;
        if (src) src.setData(buildPostosGeoJSON(adjustedPostosFixos));
    }, [adjustedPostosFixos]);

    // ── Update Routes ───────────────────────────────────────────────────────

    useEffect(() => {
        const map = mapRef.current;
        if (!map || !layersReady.current) return;
        const src = map.getSource(SOURCES.routeActive) as maplibregl.GeoJSONSource | undefined;
        if (src) src.setData(routeToGeoJSON(activeRoute));
    }, [activeRoute]);

    useEffect(() => {
        const map = mapRef.current;
        if (!map || !layersReady.current) return;
        const src = map.getSource(SOURCES.routeTraversed) as maplibregl.GeoJSONSource | undefined;
        if (src) src.setData(routeToGeoJSON(traversedRoute));
    }, [traversedRoute]);

    // ── Update Operator Position ────────────────────────────────────────────

    useEffect(() => {
        const map = mapRef.current;
        if (!map || !layersReady.current) return;
        const src = map.getSource(SOURCES.operator) as maplibregl.GeoJSONSource | undefined;
        if (!src) return;
        if (adjustedOperatorPosition) {
            src.setData({
                type: 'FeatureCollection',
                features: [{
                    type: 'Feature',
                    geometry: { type: 'Point', coordinates: [adjustedOperatorPosition.lng, adjustedOperatorPosition.lat] },
                    properties: { bearing: adjustedOperatorPosition.bearing ?? 0 },
                }],
            });
        } else {
            src.setData(emptyFC());
        }
    }, [adjustedOperatorPosition]);

    // ── SOS Pulse Animation ─────────────────────────────────────────────────

    useEffect(() => {
        const map = mapRef.current;
        if (!map || !layersReady.current || adjustedSosAlerts.length === 0) return;

        let frame: number;
        const start = performance.now();

        const animate = () => {
            const elapsed = performance.now() - start;
            const t = (elapsed % 2000) / 2000; // 2s cycle
            const radius = 15 + 20 * Math.sin(t * Math.PI);
            const opacity = 0.35 - 0.25 * Math.sin(t * Math.PI);

            if (map.getLayer(LAYERS.sosPulse)) {
                map.setPaintProperty(LAYERS.sosPulse, 'circle-radius', radius);
                map.setPaintProperty(LAYERS.sosPulse, 'circle-opacity', opacity);
            }
            frame = requestAnimationFrame(animate);
        };

        frame = requestAnimationFrame(animate);
        return () => cancelAnimationFrame(frame);
    }, [adjustedSosAlerts.length]);

    // ── Render ──────────────────────────────────────────────────────────────

    return (
        <div
            ref={containerRef}
            style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                borderRadius: isFullscreen ? 0 : '16px',
                overflow: 'hidden',
            }}
        />
    );
});

export default FleetMap;
