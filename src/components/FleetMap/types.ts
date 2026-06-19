import type maplibregl from 'maplibre-gl';

// ── FleetMap Types ─────────────────────────────────────────────────────────────

export interface FleetAssistida {
    id: string;
    lat: number;
    lng: number;
    name: string;
    status: 'valida' | 'indeterminada' | 'vencida' | 'cancelada';
    fotoUrl?: string;
    isSos?: boolean;
    isTarget?: boolean;
    isVisited?: boolean;
    isInactive?: boolean;
}

export interface FleetViatura {
    id: string;
    lat: number;
    lng: number;
    bearing: number;
    name: string;
    isPatrolling: boolean;
    speed?: number; // km/h
    lastUpdate: number; // timestamp
    // Interpolation state (managed internally)
    _prevLat?: number;
    _prevLng?: number;
    _prevBearing?: number;
    _interpStart?: number;
}

export interface FleetSos {
    id: string;
    lat: number;
    lng: number;
    name: string;
    status: string;
}

export interface FleetPostoFixo {
    id: string;
    lat: number;
    lng: number;
    name: string;
    tipo: 'escola' | 'hospital' | 'posto_saude' | 'predio_publico';
    isInactive?: boolean;
}

export interface FleetRoute {
    id: string;
    geometry: [number, number][]; // [lat, lng][]
    color?: string;
    width?: number;
}

export interface FleetMapHandle {
    flyTo: (lat: number, lng: number, zoom?: number) => void;
    fitBounds: (markers: { lat: number; lng: number }[], padding?: number) => void;
    highlightMarker: (id: string | null) => void;
    getZoom: () => number;
    getCenter: () => { lat: number; lng: number };
    getMapInstance: () => maplibregl.Map | null;
}

export interface FleetMapProps {
    // Data
    assistidas: FleetAssistida[];
    viaturas: FleetViatura[];
    sosAlerts: FleetSos[];
    postosFixos?: FleetPostoFixo[];
    activeRoute?: FleetRoute | null;
    traversedRoute?: FleetRoute | null;
    operatorPosition?: { lat: number; lng: number; bearing?: number } | null;

    // Config
    mapMode?: 'street' | 'satellite';
    monitoringMode?: boolean;
    clusterRadius?: number;
    initialCenter?: [number, number];
    initialZoom?: number;
    isFullscreen?: boolean;

    // Callbacks
    onAssistidaClick?: (id: string) => void;
    onViaturaClick?: (id: string) => void;
    onSosClick?: (id: string) => void;
    onPostoClick?: (id: string) => void;
    onMapClick?: () => void;
    onZoomChange?: (zoom: number) => void;
}

// GeoJSON Feature helpers
export type AssistidaFeature = GeoJSON.Feature<GeoJSON.Point, {
    id: string;
    name: string;
    status: string;
    isSos: boolean;
    isTarget: boolean;
    isVisited: boolean;
    fotoUrl: string;
}>;

export type ViaturaFeature = GeoJSON.Feature<GeoJSON.Point, {
    id: string;
    name: string;
    bearing: number;
    isPatrolling: boolean;
    speed: number;
}>;
