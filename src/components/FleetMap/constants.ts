// ── FleetMap Constants ──────────────────────────────────────────────────────────

// Interpolation
export const INTERP_DURATION_MS = 400;

// Throttle
export const POSITION_THROTTLE_MS = 500;
export const BATCH_FLUSH_MS = 200;

// Clusters
export const CLUSTER_RADIUS = 50;
export const CLUSTER_MAX_ZOOM = 16;

// Zoom levels for detail management
export const ZOOM_SHOW_LABELS = 14;
export const ZOOM_SHOW_GEOFENCES = 16;
export const ZOOM_SHOW_INDIVIDUAL = 12;

// Route
export const ROUTE_SIMPLIFY_TOLERANCE = 0.00005; // ~5m

// Colors
export const COLORS = {
    routeActive: '#7950f2',
    routeTraversed: '#94a3b8',
    routeOutline: '#ffffff',
    clusterBg: '#4c6ef5',
    clusterText: '#ffffff',
    assistidaValida: '#40c057',
    assistidaIndeterminada: '#7950f2',
    assistidaVencida: '#868e96',
    assistidaTarget: '#f59f00',
    sosActive: '#e03131',
    viaturaActive: '#2563eb',
    viaturaIdle: '#94a3b8',
    operatorDot: '#4285F4',
} as const;

// Map styles
export const OSM_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const SATELLITE_TILES = 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}';

// Source IDs
export const SOURCES = {
    assistidas: 'assistidas-source',
    postosFixos: 'postos-fixos-source',
    viaturas: 'viaturas-source',
    sos: 'sos-source',
    routeActive: 'route-active-source',
    routeTraversed: 'route-traversed-source',
    operator: 'operator-source',
} as const;

// Layer IDs
export const LAYERS = {
    // Assistidas
    assistidasCluster: 'assistidas-cluster',
    assistidasClusterCount: 'assistidas-cluster-count',
    assistidasTargetPulse: 'assistidas-target-pulse',
    assistidasUnclustered: 'assistidas-unclustered',
    assistidasLabel: 'assistidas-label',
    // Postos fixos
    postosFixos: 'postos-fixos-layer',
    postosFixosLabel: 'postos-fixos-label',
    // Viaturas
    viaturaPulse: 'viaturas-pulse',
    viaturas: 'viaturas-layer',
    viaturasLabel: 'viaturas-label',
    // SOS
    sosPulse: 'sos-pulse',
    sosIcon: 'sos-icon',
    // Routes
    routeActiveOutline: 'route-active-outline',
    routeActiveLine: 'route-active-line',
    routeTraversedLine: 'route-traversed-line',
    // Operator
    operatorDot: 'operator-dot',
    operatorAccuracy: 'operator-accuracy',
} as const;
