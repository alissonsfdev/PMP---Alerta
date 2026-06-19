import { useEffect, useRef, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
    Layers,
    Navigation,
    Maximize2,
    Minimize2,
    MapPin,
    X,
    ExternalLink,
    Route,
    Volume2,
    VolumeX,
    Radio,
    AlertTriangle,
    CheckCircle,
    Play,
    FileText,
    Globe,
    Map as MapIcon,
    Layout,
    Building2,
    Users,
    ChevronDown,
    ChevronUp
} from 'lucide-react';
import { format } from 'date-fns';
import useAuthStore from '../store/authStore';
import { supabase } from '../lib/supabase';
import { startPatrolTracking, stopPatrolTracking, isPatrolling, getPatrolProgress, haversineMeters } from '../services/patrolService';
import { getSosRedisLocation } from '../lib/redis';
// @ts-ignore
import 'leaflet-rotate-map';
import { Compass } from 'lucide-react';

// Fix default leaflet marker icon
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png';
import markerIcon from 'leaflet/dist/images/marker-icon.png';
import markerShadow from 'leaflet/dist/images/marker-shadow.png';

delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
    iconUrl: markerIcon,
    iconRetinaUrl: markerIcon2x,
    shadowUrl: markerShadow,
});

// Custom icons for assistidas
function createAssistidaIcon(color: string, fotoUrl?: string, pulse = false, isFocused = false) {
    const pulseClass = pulse ? 'sos' : '';
    const scale = isFocused ? 'transform: scale(1.2); z-index: 1000;' : '';
    const bgAttr = fotoUrl
        ? `background-image: url('${fotoUrl}'); background-size: cover; background-position: center;`
        : `background: #f8f9fa; display:flex; align-items:center; justify-content:center;`;

    // Mulher / Avatar svg fallback
    const svgIcon = !fotoUrl ? `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>` : '';

    return L.divIcon({
        className: 'custom-marker',
        html: `<div style="
      width: 36px; height: 36px;
      ${bgAttr}
      border: 3px solid ${color};
      border-radius: 50%;
      box-shadow: 0 0 0 2px white, 0 3px 8px rgba(0,0,0,0.3);
      transition: transform 0.2s;
      ${scale}
      ${pulse ? 'animation: sosPulse 1s ease-in-out infinite;' : ''}
    " class="${pulseClass}">${svgIcon}</div>`,
        iconSize: [36, 36],
        iconAnchor: [18, 18],
        popupAnchor: [0, -18],
    });
}

// Ícone de escudo para agentes de segurança em patrulha
const ICON_ADMIN = L.divIcon({
    className: 'admin-patrol-icon',
    html: `<div style="
        width:36px;height:36px;border-radius:50%;
        background:linear-gradient(135deg,#1971c2,#1864ab);
        border:3px solid #fff;
        box-shadow:0 2px 8px rgba(0,0,0,0.4);
        display:flex;align-items:center;justify-content:center;
        color:white;font-size:18px;
        animation:adminPulse 2s ease-in-out infinite;
    ">🛡️</div>`,
    iconSize: [36, 36],
    iconAnchor: [18, 18],
    popupAnchor: [0, -20],
});

// Variante com offset (usada quando o admin está precisamente colado à assistida para evitar sobreposição total)
const ICON_ADMIN_OFFSET = L.divIcon({
    className: 'admin-patrol-icon offset',
    html: `<div style="
        width:32px;height:32px;border-radius:50%;
        background:linear-gradient(135deg,#1971c2,#1864ab);
        border:2px solid #fff;
        box-shadow:0 2px 8px rgba(0,0,0,0.4);
        display:flex;align-items:center;justify-content:center;
        color:white;font-size:16px;
        animation:adminPulse 2s ease-in-out infinite;
    ">🚓</div>`,
    iconSize: [32, 32],
    iconAnchor: [-10, 36], // Desloca a âncora para a direita e para cima
    popupAnchor: [16, -36],
});

// Ícones para postos fixos por tipo
const POSTO_TIPO_EMOJI: Record<string, string> = {
    escola: '🏫',
    hospital: '🏥',
    posto_saude: '💊',
    predio_publico: '🏛️',
};

function createPostoFixoIcon(tipo: string) {
    const emoji = POSTO_TIPO_EMOJI[tipo] || '📍';
    return L.divIcon({
        className: 'posto-fixo-icon',
        html: `<div style="
            width:32px;height:32px;border-radius:8px;
            background:linear-gradient(135deg,#20c997,#12b886);
            border:2px solid #fff;
            box-shadow:0 2px 8px rgba(0,0,0,0.3);
            display:flex;align-items:center;justify-content:center;
            color:white;font-size:16px;
        ">${emoji}</div>`,
        iconSize: [32, 32],
        iconAnchor: [16, 16],
        popupAnchor: [0, -18],
    });
}

interface MapMarker {
    id: string;
    cidade_id: string;
    lat: number;
    lng: number;
    name: string;
    status: 'valida' | 'vencida' | 'indeterminada';
    isSos: boolean;
    isTemp?: boolean;
    fotoUrl?: string;
    endereco?: string;
    sosId?: string;
    sosStatus?: string;
    sosAdminId?: string;
    sosChegouLocalEm?: string;
    sosLatAtual?: number;
    sosLngAtual?: number;
}

interface PostoFixo {
    id: string;
    nome: string;
    tipo: string;
    latitude: number;
    longitude: number;
    ativo: boolean;
}

interface AdminLocation {
    admin_id: string;
    nome: string;
    latitude: number;
    longitude: number;
    is_patrolling: boolean;
    patrol_visited?: number;
    patrol_total?: number;
    patrol_cycle?: number;
    patrol_dwell_start?: string | null;
    patrol_dwell_required_s?: number | null;
    patrol_target_name?: string | null;
    patrol_fila_restante?: number;
    patrol_checkins_realizados?: number;
    patrol_assistida_atual_id?: string | null;
}

export default function MapaPage() {
    const [searchParams] = useSearchParams();
    const mapRef = useRef<HTMLDivElement>(null);
    const mapInstanceRef = useRef<L.Map | null>(null);
    const markersLayerRef = useRef<L.LayerGroup | null>(null);
    const routeLayerRef = useRef<L.LayerGroup | null>(null);
    const { profile, selectedCityId, isCoordenador } = useAuthStore();
    const navigate = useNavigate();
    const isMaster = profile?.tipo === 'master';
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [showPanel, setShowPanel] = useState(false);
    const [legendExpanded, setLegendExpanded] = useState(false);
    const [selectedMarker, setSelectedMarker] = useState<MapMarker | null>(null);
    const [userPosition, setUserPosition] = useState<[number, number] | null>(null);
    const [routeActive, setRouteActive] = useState(false);

    // Admin locations on map
    const [adminLocations, setAdminLocations] = useState<AdminLocation[]>([]);
    const adminLayerRef = useRef<L.LayerGroup | null>(null);
    const [patrolActive, setPatrolActive] = useState(isPatrolling());
    const [patrolModo, setPatrolModo] = useState<'assistidas' | 'postos_fixos'>('assistidas');
    const [showPatrolModeModal, setShowPatrolModeModal] = useState(false);
    const [mapMode, setMapMode] = useState<'street' | 'satellite'>('street');
    const [isFollowingOperator, setIsFollowingOperator] = useState(true);
    const tileLayerRef = useRef<L.TileLayer | null>(null);
    const [currentHeading, setCurrentHeading] = useState(0);

    // Postos fixos
    const [postosFixos, setPostosFixos] = useState<PostoFixo[]>([]);
    const postosLayerRef = useRef<L.LayerGroup | null>(null);
    const postoMarkersMapRef = useRef<Map<string, L.Marker>>(new Map());

    // Referências para gerenciar instâncias de markers e não destruí-los/re-criá-los:
    const assistidaMarkersMapRef = useRef<Map<string, L.Marker>>(new Map());
    const adminMarkersMapRef = useRef<Map<string, L.Marker>>(new Map());

    // For 1-minute delay calculation
    const [currentTime, setCurrentTime] = useState(Date.now());
    useEffect(() => {
        const intv = setInterval(() => setCurrentTime(Date.now()), 1000);
        return () => clearInterval(intv);
    }, []);

    // Tracking de SOS
    const [sosTrackingId, setSosTrackingId] = useState<string | null>(null);
    const [sosWatchId, setSosWatchId] = useState<number | null>(null);
    const targetSosCoords = useRef<{ lat: number, lng: number } | null>(null);

    // Sirene & Áudio
    const [sireneMuted, setSireneMuted] = useState(false);
    const sireneRef = useRef<HTMLAudioElement | null>(null);
    const prevAtivosRef = useRef<number>(0);
    const autoCenteredRef = useRef(false);

    // Inicializar áudio da sirene
    useEffect(() => {
        const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
        const sampleRate = audioCtx.sampleRate;
        const duration = 3;
        const buffer = audioCtx.createBuffer(1, sampleRate * duration, sampleRate);
        const data = buffer.getChannelData(0);

        for (let i = 0; i < data.length; i++) {
            const t = i / sampleRate;
            const freq = 600 + 600 * Math.sin(2 * Math.PI * 1.5 * t);
            data[i] = 0.3 * Math.sin(2 * Math.PI * freq * t);
        }

        (sireneRef as any).audioCtx = audioCtx;
        (sireneRef as any).buffer = buffer;

        return () => { audioCtx.close(); };
    }, []);

    const playSirene = () => {
        try {
            const audioCtx = (sireneRef as any).audioCtx as AudioContext;
            const buffer = (sireneRef as any).buffer as AudioBuffer;
            if (!audioCtx || !buffer) return;
            if (audioCtx.state === 'suspended') audioCtx.resume();

            const source = audioCtx.createBufferSource();
            source.buffer = buffer;
            source.connect(audioCtx.destination);
            source.start();
        } catch (err) {
            console.error('Erro ao tocar sirene:', err);
        }
    };

    // Modal de relatorio SOS
    const [showReportModal, setShowReportModal] = useState(false);
    const [reportAlertaId, setReportAlertaId] = useState<string | null>(null);
    const [reportText, setReportText] = useState('');
    const [isSavingReport, setIsSavingReport] = useState(false);

    // Modal de relatorio de PB (Checkin Automático)
    const [showPBReportModal, setShowPBReportModal] = useState(false);
    const [pbCheckinId, setPbCheckinId] = useState<string | null>(null);
    const [pbReportText, setPbReportText] = useState('');
    const [isSavingPBReport, setIsSavingPBReport] = useState(false);

    // Modal de escolha de Navegação SOS
    const [showNavChoice, setShowNavChoice] = useState(false);
    const [navChoiceCoords, setNavChoiceCoords] = useState<{ lat: number, lng: number } | null>(null);
    const [navChoiceRoute, setNavChoiceRoute] = useState<string | null>(null);

    const handleUpdateStatus = async (id: string, newStatus: string, relatorio?: string) => {
        try {
            const updates: any = { status: newStatus, admin_responsavel_id: profile?.id };
            if (newStatus === 'confirmado') updates.confirmado_em = new Date().toISOString();
            if (newStatus === 'em_deslocamento') updates.em_deslocamento_em = new Date().toISOString();
            if (newStatus === 'no_local') updates.chegou_local_em = new Date().toISOString();
            if (newStatus === 'finalizado') {
                updates.finalizado_em = new Date().toISOString();
                if (relatorio) updates.relatorio = relatorio;
            }
            const { error } = await supabase.from('alertas_sos').update(updates).eq('id', id);
            if (error) throw error;
            fetchMarkers();
        } catch (error: any) {
            alert('Erro ao atualizar status do alerta: ' + error.message);
        }
    };

    useEffect(() => {
        const handleAtenderSOS = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (!detail) return;
            const { id, lat, lng } = detail;

            if (confirm('Assumir e iniciar deslocamento para esta ocorrência?')) {
                handleUpdateStatus(id, 'em_deslocamento');
                targetSosCoords.current = { lat, lng };
                setSosTrackingId(id);
                setNavChoiceCoords({ lat, lng });
                setShowNavChoice(true);
            }
        };

        const handlePatrolCheckin = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (!detail) return;
            const { checkinId } = detail;
            // Play notification sound
            try {
                const audio = new Audio('/notification.mp3'); // or any system beep
                audio.play().catch(() => { });
            } catch (e) { }

            setPbCheckinId(checkinId);
            setPbReportText('');
            setShowPBReportModal(true);
        };

        const handleNavSos = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (detail && detail.id) {
                handleOpenReport(detail.id);
            }
        };

        window.addEventListener('atender-sos', handleAtenderSOS);
        window.addEventListener('patrol-checkin', handlePatrolCheckin);
        window.addEventListener('nav-sos', handleNavSos);
        return () => {
            window.removeEventListener('atender-sos', handleAtenderSOS);
            window.removeEventListener('patrol-checkin', handlePatrolCheckin);
            window.removeEventListener('nav-sos', handleNavSos);
        };
    }, []);

    const handleOpenReport = (alertaId: string) => {
        setReportAlertaId(alertaId);
        setReportText('');
        setShowReportModal(true);
    };

    const handleSubmitReport = async () => {
        if (!reportAlertaId) return;
        if (!reportText.trim()) {
            alert('O relatório não pode estar vazio.');
            return;
        }
        setIsSavingReport(true);
        await handleUpdateStatus(reportAlertaId, 'finalizado', reportText);
        setIsSavingReport(false);
        setShowReportModal(false);
        setReportAlertaId(null);
        setReportText('');
    };

    const handleSubmitPBReport = async () => {
        if (!pbCheckinId) return;
        if (!pbReportText.trim()) {
            alert('O relatório de PB não pode estar vazio.');
            return;
        }
        setIsSavingPBReport(true);
        try {
            const { error } = await supabase.from('checkins_ronda').update({ relatorio: pbReportText }).eq('id', pbCheckinId);
            if (error) throw error;
            setIsSavingPBReport(false);
            setShowPBReportModal(false);
            setPbCheckinId(null);
            setPbReportText('');
        } catch (err: any) {
            alert('Erro ao salvar o relatório: ' + err.message);
            setIsSavingPBReport(false);
        }
    };

    // Query params from Assistidas page
    const focusLat = searchParams.get('lat');
    const focusLng = searchParams.get('lng');
    const focusId = searchParams.get('id');

    // Ready to fetch points from Maps via Supabase
    const [markers, setMarkers] = useState<MapMarker[]>([]);

    useEffect(() => {
        fetchMarkers();

        // Subscribe to real-time SOS updates
        const channel = supabase
            .channel('mapa_alertas_sos_changes')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'alertas_sos' }, () => { fetchMarkers(); })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'assistidas' }, () => { fetchMarkers(); })
            .subscribe();

        // Polling a cada 5s como backup ágil caso o websocket caia
        const interval = setInterval(fetchMarkers, 5000);

        return () => {
            supabase.removeChannel(channel);
            clearInterval(interval);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedCityId, profile?.cidade_id]);

    const fetchMarkers = async () => {
        const targetCityId = isMaster ? (selectedCityId || profile?.cidade_id) : profile?.cidade_id;

        // Fetch Assistidas (inclui localização temporária e foto)
        // Não filtrar por latitude_residencia is not null — SOS ativos podem ter lat/lng própria
        let assistidasQuery = supabase.from('assistidas').select('id, nome_completo, endereco, latitude_residencia, longitude_residencia, medida_fim, medida_indeterminada, temp_latitude, temp_longitude, temp_location_until, foto_url, cidade_id');
        if (targetCityId) {
            assistidasQuery = assistidasQuery.eq('cidade_id', targetCityId);
        }

        // Fetch active SOS
        let sosQuery = supabase.from('alertas_sos').select('id, assistida_id, status, admin_responsavel_id, chegou_local_em, latitude_atual, longitude_atual, latitude_inicial, longitude_inicial').in('status', ['ativo', 'confirmado', 'em_deslocamento', 'no_local']);
        if (targetCityId) {
            sosQuery = sosQuery.eq('cidade_id', targetCityId);
        }

        const [resAssistidas, resSOS] = await Promise.all([assistidasQuery, sosQuery]);

        if (resAssistidas.data) {
            const activeSOSMap = new Map();
            const activeSOSStatusMap = new Map();
            const activeSOSAdminMap = new Map();
            const activeSOSChegouEmMap = new Map();
            const activeSOSLocationMap = new Map<string, { lat: number, lng: number }>();

            resSOS.data?.forEach(s => {
                activeSOSMap.set(s.assistida_id, s.id);
                activeSOSStatusMap.set(s.assistida_id, s.status);
                activeSOSAdminMap.set(s.assistida_id, s.admin_responsavel_id);
                activeSOSChegouEmMap.set(s.assistida_id, s.chegou_local_em);
                // Priorizar latitude_atual, fallback para latitude_inicial
                const lat = s.latitude_atual || s.latitude_inicial;
                const lng = s.longitude_atual || s.longitude_inicial;
                if (lat && lng) {
                    activeSOSLocationMap.set(s.assistida_id, { lat, lng });
                }
            });

            // Tocar som se a quantidade de ativos aumentou
            if (resSOS.data && resSOS.data.length > prevAtivosRef.current) {
                if (!sireneMuted) {
                    playSirene();
                }
            }
            prevAtivosRef.current = resSOS.data ? resSOS.data.length : 0;

            const now = new Date();
            const arr: MapMarker[] = [];
            resAssistidas.data.forEach(ast => {
                // Usar localização temporária se estiver ativa
                const tempActive = ast.temp_latitude && ast.temp_longitude && ast.temp_location_until && new Date(ast.temp_location_until) > now;

                // Priorizar localização do SOS se houver um ativo
                const sosLocation = activeSOSLocationMap.get(ast.id);
                const useLat = sosLocation ? sosLocation.lat : (tempActive ? Number(ast.temp_latitude) : ast.latitude_residencia);
                const useLng = sosLocation ? sosLocation.lng : (tempActive ? Number(ast.temp_longitude) : ast.longitude_residencia);

                // Pular assistidas sem nenhuma coordenada válida
                if (!useLat || !useLng) return;

                const isIndeterminate = !!ast.medida_indeterminada;
                const isVencida = !isIndeterminate && ast.medida_fim && new Date(ast.medida_fim) < new Date(new Date().setHours(0, 0, 0, 0));
                const measureStatus = isIndeterminate ? 'indeterminada' : (isVencida ? 'vencida' : 'valida');
                const isSos = activeSOSMap.has(ast.id);

                arr.push({
                    id: ast.id,
                    cidade_id: ast.cidade_id,
                    lat: useLat,
                    lng: useLng,
                    name: ast.nome_completo + (tempActive ? ' (Localização Temporária)' : ''),
                    status: measureStatus,
                    isSos,
                    isTemp: tempActive,
                    fotoUrl: ast.foto_url,
                    endereco: tempActive ? 'Localização informada via GPS.' : ast.endereco,
                    sosId: activeSOSMap.get(ast.id),
                    sosStatus: activeSOSStatusMap.get(ast.id),
                    sosAdminId: activeSOSAdminMap.get(ast.id),
                    sosChegouLocalEm: activeSOSChegouEmMap.get(ast.id),
                });
            });

            setMarkers(arr);
        }
    };

    // SOS Redis Real-time Polling (Extra granular)
    useEffect(() => {
        let intv: number | null = null;

        const pollRedis = async () => {
            const activeSOSMarkers = markers.filter(m => m.isSos && m.sosId);
            if (activeSOSMarkers.length === 0) return;

            for (const m of activeSOSMarkers) {
                const redisPos = await getSosRedisLocation(m.sosId!);
                if (redisPos) {
                    setMarkers(prev => prev.map(p => p.id === m.id ? { ...p, lat: redisPos.lat, lng: redisPos.lng } : p));
                }
            }
        };

        if (markers.some(m => m.isSos)) {
            intv = window.setInterval(pollRedis, 2000);
        }

        return () => {
            if (intv) clearInterval(intv);
        };
    }, [markers]);

    // Initialize map
    useEffect(() => {
        if (!mapRef.current || mapInstanceRef.current) return;

        const defaultCenter: [number, number] = focusLat && focusLng
            ? [parseFloat(focusLat), parseFloat(focusLng)]
            : [-9.6658, -35.7350];

        const defaultZoom = focusLat ? 17 : 14;

        const map = (L as any).map(mapRef.current, {
            center: defaultCenter,
            zoom: defaultZoom,
            zoomControl: false,
            rotate: true,
            touchRotate: true
        });

        const streetTiles = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '&copy; OpenStreetMap contributors',
            maxZoom: 19,
        });

        const satelliteTiles = L.tileLayer('https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', {
            attribution: '&copy; Google Maps',
            maxZoom: 21,
        });

        tileLayerRef.current = mapMode === 'street' ? streetTiles : satelliteTiles;
        tileLayerRef.current.addTo(map);

        L.control.zoom({ position: 'bottomright' }).addTo(map);

        mapInstanceRef.current = map;
        markersLayerRef.current = L.layerGroup().addTo(map);
        routeLayerRef.current = L.layerGroup().addTo(map);
        adminLayerRef.current = L.layerGroup().addTo(map);
        postosLayerRef.current = L.layerGroup().addTo(map);

        // Geolocation listener for operator follow/rotate
        let watchId: number | null = null;
        if (navigator.geolocation) {
            watchId = navigator.geolocation.watchPosition(
                (pos) => {
                    const lat = pos.coords.latitude;
                    const lng = pos.coords.longitude;
                    setUserPosition([lat, lng]);

                    if (pos.coords.heading !== null && pos.coords.heading !== undefined) {
                        setCurrentHeading(pos.coords.heading);
                    }
                },
                () => { },
                { enableHighAccuracy: true, maximumAge: 1000, timeout: 10000 }
            );
        }

        return () => {
            if (watchId !== null) navigator.geolocation.clearWatch(watchId);
            map.remove();
            mapInstanceRef.current = null;
        };
    }, []);

    // Switch Tile Layer
    useEffect(() => {
        if (!mapInstanceRef.current) return;

        if (tileLayerRef.current) {
            tileLayerRef.current.remove();
        }

        const newTiles = mapMode === 'street'
            ? L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 })
            : L.tileLayer('https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', { maxZoom: 21 });

        tileLayerRef.current = newTiles;
        tileLayerRef.current.addTo(mapInstanceRef.current);
    }, [mapMode]);

    // Apply Rotation and Follow
    useEffect(() => {
        const map = mapInstanceRef.current as any;
        if (!map) return;

        const isOperatorActive = patrolActive || !!sosTrackingId;

        if (isFollowingOperator && userPosition && isOperatorActive) {
            map.setView(userPosition, map.getZoom(), { animate: true });
            if (currentHeading !== 0) {
                map.setBearing(currentHeading);
            }
        } else if (!isFollowingOperator || !isOperatorActive) {
            // Se parar de seguir ou não estiver em operação, volta ao norte gradualmente se quiser
            // map.setBearing(0); 
        }
    }, [userPosition, currentHeading, isFollowingOperator, patrolActive, sosTrackingId]);

    // Update markers & handle focus
    useEffect(() => {
        if (!markersLayerRef.current) return;

        const currentMarkerIds = new Set<string>();

        markers.forEach((m) => {
            currentMarkerIds.add(m.id);

            const isFocused = !!(focusId && m.id === focusId);

            const color = isFocused ? '#f59f00'
                : m.status === 'indeterminada' ? '#7950f2'
                    : m.status === 'vencida' ? '#adb5bd'
                        : '#4c6ef5';

            const icon = createAssistidaIcon(color, m.fotoUrl, m.isSos, isFocused);

            const photoHtml = m.fotoUrl
                ? `<img src="${m.fotoUrl}" style="width:40px;height:40px;border-radius:50%;object-fit:cover;border:2px solid ${color};flex-shrink:0;"/>`
                : `<div style="width:40px;height:40px;border-radius:50%;background:#f1f3f5;display:flex;align-items:center;justify-content:center;border:2px solid ${color};flex-shrink:0;"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#868e96" stroke-width="2"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg></div>`;

            const popupHtml = `
        <div style="min-width:220px">
          <div style="display:flex; align-items:center; gap:10px; margin-bottom: 8px;">
            ${photoHtml}
            <div style="flex:1;">
                <strong style="font-size:14px; line-height:1.2;">${m.name}</strong><br/>
                <span style="color:#868e96;font-size:11px; line-height:1.1; display:block; margin-top:2px;">${m.endereco || ''}</span>
            </div>
          </div>
          <span class="badge badge-${m.status === 'vencida' ? 'neutral' : (m.status === 'indeterminada' ? 'info' : 'success')}" style="margin-top:2px;display:inline-block">
            ${m.status === 'vencida' ? '⚪ Medida Vencida' : (m.status === 'indeterminada' ? '🟣 Medida Indeterminada' : '🔵 Medida Válida')}
          </span>
          ${m.isSos ? `<span class="badge badge-danger" style="margin-top:2px; margin-left: 4px; display:inline-block">🔴 SOS Ativo</span>` : ''}
          ${m.isTemp ? `<span class="badge badge-info" style="margin-top:2px; margin-left: 4px; display:inline-block; background:rgba(25,113,194,0.1); color:#1971c2; border:1px solid #1971c2;">📍 Localização Temporária</span>` : ''}
          ${m.isSos && m.sosId ? (
                    m.sosStatus === 'no_local' && m.sosAdminId === profile?.id ? (
                        m.sosChegouLocalEm && (currentTime - new Date(m.sosChegouLocalEm).getTime() >= 60000) ? `
            <div style="margin-top: 10px;">
                <button onclick="window.dispatchEvent(new CustomEvent('nav-sos', {detail: {id: '${m.sosId}'}}))" style="background: var(--success-500); color: white; padding: 6px 8px; border: none; border-radius: 4px; font-size: 13px; font-weight: 500; cursor: pointer; width: 100%; display: flex; align-items: center; justify-content: center; gap: 6px;">
                    📝 Fazer Relatório & Encerrar
                </button>
            </div>
            ` : `
            <div style="margin-top: 10px; background:var(--bg-tertiary); color:var(--text-muted); padding:6px; border-radius:4px; text-align:center; font-size:12px; font-weight:600;">
                ⏳ Aguardando liberação do relatório (${m.sosChegouLocalEm ? Math.max(0, 60 - Math.floor((currentTime - new Date(m.sosChegouLocalEm).getTime()) / 1000)) : 60}s)
            </div>
            `
                    ) : (m.sosStatus === 'em_deslocamento' || sosTrackingId === m.sosId) ? (
                        (m.sosAdminId === profile?.id || sosTrackingId === m.sosId) ? `
            <div style="margin-top: 10px; background:var(--warning-500); color:white; padding:6px; border-radius:4px; text-align:center; font-size:12px; font-weight:600;">
                🚔 Em Deslocamento...
            </div>
            ` : `
            <div style="margin-top: 10px; background:var(--bg-tertiary); color:var(--text-muted); padding:6px; border-radius:4px; text-align:center; font-size:12px; font-weight:600;">
                🚔 Em Atendimento
            </div>
            `
                    ) : `
            <div style="margin-top: 10px;">
                <button onclick="window.dispatchEvent(new CustomEvent('atender-sos', {detail: {id: '${m.sosId}', lat: ${m.lat}, lng: ${m.lng}}}))" style="background: #4c6ef5; color: white; padding: 6px 8px; border: none; border-radius: 4px; font-size: 13px; font-weight: 500; cursor: pointer; width: 100%; display: flex; align-items: center; justify-content: center; gap: 6px;">
                    ▶️ Atender S.O.S (Iniciar)
                </button>
            </div>
            `
                ) : ''}
          <div style="margin-top:8px;display:flex;gap:6px">
            <a href="https://www.google.com/maps/dir/?api=1&destination=${m.lat},${m.lng}"
               target="_blank" rel="noopener"
               style="font-size:12px;color:#4263eb;text-decoration:none;display:flex;align-items:center;gap:3px">
              📍 Google Maps
            </a>
            <a href="https://www.waze.com/ul?ll=${m.lat},${m.lng}&navigate=yes"
               target="_blank" rel="noopener"
               style="font-size:12px;color:#4263eb;text-decoration:none;display:flex;align-items:center;gap:3px">
              🗺️ Waze
            </a>
          </div>
        </div>
      `;

            const setupMarker = (marker: L.Marker, markerData: MapMarker) => {
                marker.bindPopup(popupHtml, { closeButton: true, autoClose: true });

                // Link o popup ao painel lateral
                marker.on('popupopen', () => {
                    setSelectedMarker(markerData);
                    setShowPanel(true);
                });

                // Opcional: Limpar seleção ao fechar popup? 
                // Melhor manter para persistir a informação no painel mesmo trocando de vítima.
            };

            let marker = assistidaMarkersMapRef.current.get(m.id);
            if (!marker) {
                marker = L.marker([m.lat, m.lng], {
                    icon,
                    zIndexOffset: isFocused || m.isSos ? 1000 : 0
                });
                marker.addTo(markersLayerRef.current!);
                setupMarker(marker, m);
                assistidaMarkersMapRef.current.set(m.id, marker);
            } else {
                marker.setLatLng([m.lat, m.lng]);
                marker.setIcon(icon);
                marker.setZIndexOffset(isFocused || m.isSos ? 1000 : 0);

                // IMPORTANTE: Não use off('click') sem especificar a função, pois remove o handler do popup do Leaflet.
                // Atualizamos apenas o conteúdo e removemos/readicionamos o listener de popupopen se o objeto m mudou (closure)
                marker.setPopupContent(popupHtml);
                marker.off('popupopen');
                marker.on('popupopen', () => {
                    setSelectedMarker(m);
                    setShowPanel(true);
                });
            }

            if (isFocused && !marker.isPopupOpen()) {
                setSelectedMarker(m);
                setShowPanel(true);
                setTimeout(() => marker?.openPopup(), 500);
            }
        });

        // Limpar os que não existem mais
        for (const [id, marker] of assistidaMarkersMapRef.current.entries()) {
            if (!currentMarkerIds.has(id)) {
                markersLayerRef.current.removeLayer(marker);
                assistidaMarkersMapRef.current.delete(id);
            }
        }
    }, [markers, focusId, sosTrackingId, currentTime, profile?.id]);

    // ---- Postos Fixos on map ----
    useEffect(() => {
        const fetchPostos = async () => {
            const targetCityId = isMaster ? (selectedCityId || profile?.cidade_id) : profile?.cidade_id;
            let query = supabase.from('postos_fixos').select('id, nome, tipo, latitude, longitude, ativo').eq('ativo', true);
            if (targetCityId) query = query.eq('cidade_id', targetCityId);
            const { data } = await query;
            if (data) setPostosFixos(data as PostoFixo[]);
        };
        fetchPostos();
        const ch = supabase
            .channel('postos_fixos_realtime')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'postos_fixos' }, () => fetchPostos())
            .subscribe();
        return () => { supabase.removeChannel(ch); };
    }, [selectedCityId, profile?.cidade_id]);

    // Render postos fixos markers
    useEffect(() => {
        if (!postosLayerRef.current) return;
        const currentIds = new Set<string>();
        postosFixos.forEach(p => {
            if (!p.latitude || !p.longitude) return;
            currentIds.add(p.id);
            const icon = createPostoFixoIcon(p.tipo);
            const tipoLabel = p.tipo === 'escola' ? 'Escola' : p.tipo === 'hospital' ? 'Hospital' : p.tipo === 'posto_saude' ? 'Posto de Saúde' : 'Prédio Público';
            const popupHtml = `<div style="min-width:200px">
                <strong>${POSTO_TIPO_EMOJI[p.tipo] || '📍'} ${p.nome}</strong><br/>
                <span style="color:#20c997;font-size:12px">${tipoLabel}</span>
                <div style="margin-top:6px;font-size:11px;color:#868e96">📍 ${p.latitude.toFixed(5)}, ${p.longitude.toFixed(5)}</div>
                <div style="margin-top:8px;display:flex;gap:6px">
                    <a href="https://www.google.com/maps/dir/?api=1&destination=${p.latitude},${p.longitude}&travelmode=driving"
                       target="_blank" rel="noopener"
                       style="flex:1;text-align:center;font-size:12px;color:white;background:#4263eb;padding:6px 8px;border-radius:4px;text-decoration:none;font-weight:600;display:flex;align-items:center;justify-content:center;gap:4px">
                      📍 Google Maps
                    </a>
                    <a href="https://www.waze.com/ul?ll=${p.latitude},${p.longitude}&navigate=yes"
                       target="_blank" rel="noopener"
                       style="flex:1;text-align:center;font-size:12px;color:white;background:#33ccff;padding:6px 8px;border-radius:4px;text-decoration:none;font-weight:600;display:flex;align-items:center;justify-content:center;gap:4px">
                      🗺️ Waze
                    </a>
                </div>
            </div>`;
            let marker = postoMarkersMapRef.current.get(p.id);
            if (!marker) {
                marker = L.marker([p.latitude, p.longitude], { icon, zIndexOffset: 500 });
                marker.addTo(postosLayerRef.current!);
                marker.bindPopup(popupHtml);
                postoMarkersMapRef.current.set(p.id, marker);
            } else {
                marker.setLatLng([p.latitude, p.longitude]);
                marker.setIcon(icon);
                marker.setPopupContent(popupHtml);
            }
        });
        for (const [id, marker] of postoMarkersMapRef.current.entries()) {
            if (!currentIds.has(id)) {
                postosLayerRef.current.removeLayer(marker);
                postoMarkersMapRef.current.delete(id);
            }
        }
    }, [postosFixos]);

    // ---- Admin locations on map ----
    useEffect(() => {
        const fetchAdminLocations = async () => {
            const { data } = await supabase.from('admin_locations').select('*').eq('is_patrolling', true);
            if (data) setAdminLocations(data as AdminLocation[]);
        };
        fetchAdminLocations();

        const ch = supabase
            .channel('admin_locations_realtime')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'admin_locations' }, () => fetchAdminLocations())
            .subscribe();

        const intv = setInterval(fetchAdminLocations, 5000);
        return () => { supabase.removeChannel(ch); clearInterval(intv); };
    }, []);

    // Render admin markers
    useEffect(() => {
        if (!adminLayerRef.current) return;

        const currentAdminIds = new Set<string>();

        adminLocations.forEach(al => {
            if (!al.is_patrolling || !al.latitude || !al.longitude) return;
            currentAdminIds.add(al.admin_id);

            const lat = Number(al.latitude);
            const lng = Number(al.longitude);
            const isColliding = markers.some(m => haversineMeters(lat, lng, m.lat, m.lng) < 40);
            const icon = isColliding ? ICON_ADMIN_OFFSET : ICON_ADMIN;

            // Build dwell progress
            let dwellInfo = '';
            if (al.patrol_dwell_start && al.patrol_dwell_required_s) {
                const elapsed = Math.floor((Date.now() - new Date(al.patrol_dwell_start).getTime()) / 1000);
                const required = al.patrol_dwell_required_s;
                const pct = Math.min(100, Math.round((elapsed / required) * 100));
                dwellInfo = `
                <div style="margin:6px 0">
                    <div style="font-size:11px;color:#868e96;margin-bottom:3px">Permanência: ${elapsed}s / ${required}s</div>
                    <div style="background:#dee2e6;border-radius:4px;height:6px;overflow:hidden">
                        <div style="background:${pct >= 100 ? '#40c057' : '#4263eb'};height:100%;width:${pct}%;transition:width 1s"></div>
                    </div>
                </div>`;
            }

            const visited = al.patrol_visited || 0;
            const total = al.patrol_total || 0;
            const cycle = al.patrol_cycle || 1;
            const globalCheckins = al.patrol_checkins_realizados || 0;
            const targetName = al.patrol_target_name || '—';

            const popupHtml = `<div style="min-width:200px;font-family:system-ui,sans-serif">
                <div style="display:flex;align-items:center;gap:6px;margin-bottom:6px">
                    <span style="font-size:18px">🛡️</span>
                    <strong style="font-size:14px">${al.nome || 'Agente'}</strong>
                </div>
                <div style="background:#e7f5ff;border-radius:6px;padding:8px;margin-bottom:6px">
                    <div style="font-size:11px;color:#495057;margin-bottom:2px">Indo para:</div>
                    <div style="font-size:13px;font-weight:600;color:#1971c2">${targetName}</div>
                    ${dwellInfo}
                </div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px;font-size:12px">
                    <div style="background:#f1f3f5;border-radius:4px;padding:4px 6px;text-align:center">
                        <div style="color:#868e96;font-size:10px">Progresso</div>
                        <div style="font-weight:700">${visited}/${total}</div>
                    </div>
                    <div style="background:#f1f3f5;border-radius:4px;padding:4px 6px;text-align:center">
                        <div style="color:#868e96;font-size:10px">Ciclo</div>
                        <div style="font-weight:700">${cycle}°</div>
                    </div>
                    <div style="background:#f1f3f5;border-radius:4px;padding:4px 6px;text-align:center;grid-column:span 2">
                        <div style="color:#868e96;font-size:10px">Check-ins totais</div>
                        <div style="font-weight:700">${globalCheckins}</div>
                    </div>
                </div>
                ${(isMaster || isCoordenador()) ? `
                <div style="margin-top:8px;border-top:1px solid #e9ecef;padding-top:8px">
                    <button onclick="window.dispatchEvent(new CustomEvent('clear-admin-patrol', {detail: {id: '${al.admin_id}', nome: '${(al.nome || 'Agente').replace(/'/g, '\\&#39;')}'}}))" style="background:none;color:#868e96;padding:4px 6px;border:1px solid #dee2e6;border-radius:4px;font-size:11px;cursor:pointer;width:100%;transition:all .2s" onmouseover="this.style.background='#fff5f5';this.style.color='#fa5252';this.style.borderColor='#fa5252'" onmouseout="this.style.background='none';this.style.color='#868e96';this.style.borderColor='#dee2e6'">
                        Encerrar Patrulha
                    </button>
                </div>
                ` : ''}
            </div>`;

            let marker = adminMarkersMapRef.current.get(al.admin_id);
            if (!marker) {
                marker = L.marker([lat, lng], { icon, zIndexOffset: 1000 });
                marker.addTo(adminLayerRef.current!);
                marker.bindPopup(popupHtml);
                adminMarkersMapRef.current.set(al.admin_id, marker);
            } else {
                marker.setLatLng([lat, lng]);
                marker.setIcon(icon);
                marker.setPopupContent(popupHtml);
            }
        });

        for (const [id, marker] of adminMarkersMapRef.current.entries()) {
            if (!currentAdminIds.has(id)) {
                adminLayerRef.current.removeLayer(marker);
                adminMarkersMapRef.current.delete(id);
            }
        }
    }, [adminLocations, isMaster, isCoordenador, markers]);



    // Rastreamento Contínuo e Término Automático do SOS
    const lastSavedSosPos = useRef<{ lat: number, lng: number } | null>(null);

    useEffect(() => {
        if (!sosTrackingId || !targetSosCoords.current || !profile?.id) {
            if (sosWatchId !== null) {
                navigator.geolocation.clearWatch(sosWatchId);
                setSosWatchId(null);
                lastSavedSosPos.current = null;

                if (!isPatrolling() && profile?.id) {
                    supabase.from('admin_locations').update({ is_patrolling: false }).eq('admin_id', profile.id).then();
                }
            }
            return;
        }

        const target = targetSosCoords.current;

        const wid = navigator.geolocation.watchPosition(
            async (pos) => {
                const { latitude, longitude } = pos.coords;

                const lastSaved = lastSavedSosPos.current;
                const distToLastSaved = lastSaved ? haversineMeters(latitude, longitude, lastSaved.lat, lastSaved.lng) : Infinity;

                // Update location every 50 meters traveled
                if (distToLastSaved >= 50) {
                    lastSavedSosPos.current = { lat: latitude, lng: longitude };
                    await supabase.from('admin_locations').upsert({
                        admin_id: profile.id,
                        cidade_id: profile.cidade_id,
                        nome: profile.nome || 'Agente',
                        latitude,
                        longitude,
                        is_patrolling: true,
                    }, { onConflict: 'admin_id' });
                }

                // Check distance to target
                const dist = haversineMeters(latitude, longitude, target.lat, target.lng);
                if (dist <= 50) {
                    navigator.geolocation.clearWatch(wid);
                    setSosWatchId(null);
                    setSosTrackingId(null);
                    lastSavedSosPos.current = null;

                    if (!isPatrolling()) {
                        await supabase.from('admin_locations').update({ is_patrolling: false }).eq('admin_id', profile.id);
                    }

                    await handleUpdateStatus(sosTrackingId, 'no_local');
                    alert('Você chegou ao local da ocorrência (raio de <50m). O status foi atualizado para "No Local". Aguarde 1 minuto para o Relatório.');
                }
            },
            (err) => console.error('SOS Watch Error:', err),
            { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }
        );

        setSosWatchId(wid);

        return () => {
            if (wid !== null) navigator.geolocation.clearWatch(wid);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sosTrackingId, profile?.id]);

    // Restore and clear tracking when markers load
    useEffect(() => {
        if (!markers.length) return;

        // Auto-resume tracking if we have one in 'em_deslocamento'
        const myActiveSOS = markers.find(m => m.sosStatus === 'em_deslocamento' && m.sosAdminId === profile?.id);
        if (myActiveSOS && sosTrackingId !== myActiveSOS.sosId) {
            targetSosCoords.current = { lat: myActiveSOS.lat, lng: myActiveSOS.lng };
            setSosTrackingId(myActiveSOS.sosId!);
        }

        // Clear tracking if it finished or we arrived
        if (sosTrackingId) {
            const currentTracked = markers.find(m => m.sosId === sosTrackingId);
            if (!currentTracked || currentTracked.sosStatus === 'no_local' || currentTracked.sosStatus === 'cancelado' || currentTracked.sosStatus === 'finalizado') {
                setSosTrackingId(null);
                if (targetSosCoords.current) targetSosCoords.current = null;
            }
        }
    }, [markers, profile?.id, sosTrackingId]);

    // Lidar com o evento do master forçar encerramento de patrulha
    useEffect(() => {
        const handleClearAdminPatrol = async (e: Event) => {
            const customEvent = e as CustomEvent<{ id: string; nome?: string }>;
            const { id, nome } = customEvent.detail;
            if (!id) return;

            // Encerrar imediatamente sem diálogo de confirmação
            try {
                await supabase.from('admin_locations').update({
                    is_patrolling: false,
                    patrol_visited: 0,
                    patrol_total: 0,
                    patrol_target_name: null,
                    patrol_dwell_start: null,
                    patrol_assistida_atual_id: null,
                }).eq('admin_id', id);

                // Fechar rota ativa do operador
                const { data: routeData } = await supabase
                    .from('rotas_ronda')
                    .select('id')
                    .eq('admin_id', id)
                    .eq('status', 'ativa')
                    .order('created_at', { ascending: false })
                    .limit(1);

                if (routeData && routeData.length > 0) {
                    await supabase.from('rotas_ronda').update({
                        status: 'finalizada',
                        finalizada_em: new Date().toISOString()
                    }).eq('id', routeData[0].id);
                }
            } catch (err) {
                console.error('Erro ao encerrar patrulha:', err);
            }
        };

        const handleStoppedExternally = () => {
            setPatrolActive(false);
            alert('Atenção: A sua patrulha foi encerrada remotamente por um Coordenador.');
        };

        // Listener para atualizar rota no mapa quando patrol avança para próximo alvo
        const handlePatrolNavigateTo = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (!detail?.target || !userPosition) return;
            const target = detail.target as { lat: number; lng: number };
            drawRouteLine(userPosition, [target.lat, target.lng]);
        };

        // Listener para limpar rota quando checkin é concluído (será redesenhada no próximo navigate-to)
        const handleCheckinSilent = () => {
            clearRoute();
        };

        window.addEventListener('clear-admin-patrol', handleClearAdminPatrol);
        window.addEventListener('patrol-stopped-externally', handleStoppedExternally);
        window.addEventListener('patrol-navigate-to', handlePatrolNavigateTo);
        window.addEventListener('patrol-checkin-silent', handleCheckinSilent);
        return () => {
            window.removeEventListener('clear-admin-patrol', handleClearAdminPatrol);
            window.removeEventListener('patrol-stopped-externally', handleStoppedExternally);
            window.removeEventListener('patrol-navigate-to', handlePatrolNavigateTo);
            window.removeEventListener('patrol-checkin-silent', handleCheckinSilent);
        };
    }, [userPosition]);

    // Draw simple route line (visual indicator)
    const drawRouteLine = (from: [number, number], to: [number, number]) => {
        if (!routeLayerRef.current) return;
        routeLayerRef.current.clearLayers();

        const polyline = L.polyline([from, to], {
            color: '#4263eb',
            weight: 4,
            opacity: 0.7,
            dashArray: '10, 10',
        }).addTo(routeLayerRef.current);

        // Fit bounds to show both points
        mapInstanceRef.current?.fitBounds(polyline.getBounds().pad(0.3));
        setRouteActive(true);
    };

    const clearRoute = () => {
        routeLayerRef.current?.clearLayers();
        setRouteActive(false);
    };

    // Resize map on fullscreen change
    useEffect(() => {
        setTimeout(() => {
            mapInstanceRef.current?.invalidateSize();
        }, 300);
    }, [isFullscreen]);

    // Focar nas assistidas mais próximas do usuário e nele mesmo no load
    useEffect(() => {
        if (!focusLat && !focusLng && userPosition && markers.length > 0 && mapInstanceRef.current && !autoCenteredRef.current) {
            autoCenteredRef.current = true;
            const userLatLng = L.latLng(userPosition[0], userPosition[1]);

            const withDist = markers.map(m => ({ m, dist: userLatLng.distanceTo(L.latLng(m.lat, m.lng)) }));
            withDist.sort((a, b) => a.dist - b.dist);
            const closest = withDist.slice(0, 10).map(x => L.latLng(x.m.lat, x.m.lng));

            const bounds = L.latLngBounds([userLatLng, ...closest]);
            mapInstanceRef.current.fitBounds(bounds, { padding: [50, 50], maxZoom: 16 });
        }
    }, [userPosition, markers, focusLat, focusLng]);

    // Check for custom patrol targets from RondasPage
    useEffect(() => {
        const customTargetsRaw = localStorage.getItem('patrol_targets');
        if (customTargetsRaw && markers.length > 0 && profile?.id) {
            try {
                const parsed = JSON.parse(customTargetsRaw);
                localStorage.removeItem('patrol_targets');
                // Support both old format (string[]) and new format ({modo, ids})
                const modo = parsed?.modo || 'assistidas';
                const targetIds: string[] = Array.isArray(parsed) ? parsed : (parsed?.ids || []);
                if (targetIds.length > 0) {
                    if (modo === 'postos_fixos') {
                        const selectedPostos = postosFixos.filter(p => targetIds.includes(p.id));
                        if (selectedPostos.length > 0) {
                            startPatrolWithPostos(selectedPostos);
                        }
                    } else {
                        const selectedMarkers = markers.filter(m => targetIds.includes(m.id));
                        if (selectedMarkers.length > 0) {
                            startPatrolWithMarkers(selectedMarkers);
                        }
                    }
                }
            } catch (e) {
                console.error("Erro ao ler patrol_targets do localStorage", e);
            }
        }
    }, [markers, postosFixos, profile?.id]);

    const toggleFullscreen = () => {
        const nextState = !isFullscreen;
        setIsFullscreen(nextState);
        window.dispatchEvent(new CustomEvent('map-fullscreen', { detail: nextState }));
    };

    const centerOnUser = () => {
        if (navigator.geolocation) {
            navigator.geolocation.getCurrentPosition((pos) => {
                const p: [number, number] = [pos.coords.latitude, pos.coords.longitude];
                setUserPosition(p);
                mapInstanceRef.current?.setView(p, 15);
            });
        }
    };

    const handleObterRota = (m: MapMarker) => {
        if (navigator.geolocation) {
            navigator.geolocation.getCurrentPosition(
                (pos) => {
                    const origin: [number, number] = [pos.coords.latitude, pos.coords.longitude];
                    drawRouteLine(origin, [m.lat, m.lng]);
                    // Also open external maps
                    window.open(
                        `https://www.google.com/maps/dir/${origin[0]},${origin[1]}/${m.lat},${m.lng}`,
                        '_blank'
                    );
                },
                () => {
                    window.open(
                        `https://www.google.com/maps/dir/?api=1&destination=${m.lat},${m.lng}`,
                        '_blank'
                    );
                }
            );
        } else {
            window.open(
                `https://www.google.com/maps/dir/?api=1&destination=${m.lat},${m.lng}`,
                '_blank'
            );
        }
    };

    const startPatrolWithPostos = (targetPostos: PostoFixo[]) => {
        if (!profile?.id) return;
        if (targetPostos.length === 0) {
            alert("Não há postos fixos selecionados para gerar rota.");
            return;
        }
        if (!navigator.geolocation) {
            alert("Geolocalização não suportada no seu navegador.");
            return;
        }

        navigator.geolocation.getCurrentPosition((pos) => {
            const originLat = pos.coords.latitude;
            const originLng = pos.coords.longitude;
            let unvisited = [...targetPostos];
            let currentPos = { lat: originLat, lng: originLng };
            const route: PostoFixo[] = [];
            const MAX_STOPS = 10;
            const iterMax = Math.min(unvisited.length, MAX_STOPS);

            while (unvisited.length > 0 && route.length < iterMax) {
                let closestIdx = 0;
                let minDist = Infinity;
                for (let i = 0; i < unvisited.length; i++) {
                    const dist = Math.pow(unvisited[i].latitude - currentPos.lat, 2) + Math.pow(unvisited[i].longitude - currentPos.lng, 2);
                    if (dist < minDist) { minDist = dist; closestIdx = i; }
                }
                const nextStop = unvisited.splice(closestIdx, 1)[0];
                route.push(nextStop);
                currentPos = { lat: nextStop.latitude, lng: nextStop.longitude };
            }

            const originStr = `${originLat},${originLng}`;
            const dest = route.pop();
            const destStr = dest ? `${dest.latitude},${dest.longitude}` : originStr;
            let googleUrl = `https://www.google.com/maps/dir/?api=1&origin=${originStr}&destination=${destStr}`;
            if (route.length > 0) {
                googleUrl += `&waypoints=${route.map(p => `${p.latitude},${p.longitude}`).join('|')}`;
            }
            window.open(googleUrl, '_blank');

            const totalTargets = dest ? route.length + 1 : 0;
            if (totalTargets > 0) {
                const finalRoute = dest ? [...route, dest] : route;
                const dwellTimeMs = 120_000;
                startPatrolTracking(profile.id, profile.cidade_id || undefined, profile.nome || 'Agente', totalTargets, {
                    dwellTimeMs,
                }).then(async () => {
                    setPatrolActive(true);
                    setPatrolModo('postos_fixos');
                    try {
                        await supabase.from('rotas_ronda').insert({
                            admin_id: profile.id,
                            cidade_id: profile.cidade_id,
                            assistidas_ids: finalRoute.map(p => p.id),
                            waypoints: finalRoute.map(p => ({ lat: p.latitude, lng: p.longitude, posto_id: p.id })),
                            modo: 'postos_fixos',
                            status: 'ativa',
                            iniciada_em: new Date().toISOString()
                        });
                    } catch (e) {
                        console.error("Falha ao criar log de rotas_ronda:", e);
                    }
                });
            }
        }, () => {
            alert("Erro ao obter sua localização para gerar a rota.");
        }, { enableHighAccuracy: true });
    };

    const startPatrolWithMarkers = (targetMarkers: MapMarker[]) => {
        if (!profile?.id) return;

        if (targetMarkers.length === 0) {
            alert("Não há assistidas válidas selecionadas para gerar rota.");
            return;
        }

        if (!navigator.geolocation) {
            alert("Geolocalização não suportada no seu navegador.");
            return;
        }

        navigator.geolocation.getCurrentPosition((pos) => {
            const originLat = pos.coords.latitude;
            const originLng = pos.coords.longitude;

            // Calcular rota gulosa (Nearest Neighbor)
            let unvisited = [...targetMarkers];
            let currentPos = { lat: originLat, lng: originLng };
            const route: MapMarker[] = [];

            // Máximo de 9 paradas (waypoints) + 1 destino = 10 itens limite do Google Maps URL
            const MAX_STOPS = 10;
            const iterMax = Math.min(unvisited.length, MAX_STOPS);

            while (unvisited.length > 0 && route.length < iterMax) {
                let closestIdx = 0;
                let minDist = Infinity;

                for (let i = 0; i < unvisited.length; i++) {
                    const dist = Math.pow(unvisited[i].lat - currentPos.lat, 2) + Math.pow(unvisited[i].lng - currentPos.lng, 2);
                    if (dist < minDist) {
                        minDist = dist;
                        closestIdx = i;
                    }
                }
                const nextStop = unvisited.splice(closestIdx, 1)[0];
                route.push(nextStop);
                currentPos = { lat: nextStop.lat, lng: nextStop.lng };
            }

            const originStr = `${originLat},${originLng}`;
            const dest = route.pop(); // Último item fica como destino
            const destStr = dest ? `${dest.lat},${dest.lng}` : originStr;

            let googleUrl = `https://www.google.com/maps/dir/?api=1&origin=${originStr}&destination=${destStr}`;
            if (route.length > 0) {
                const waypointsStr = route.map(m => `${m.lat},${m.lng}`).join('|');
                googleUrl += `&waypoints=${waypointsStr}`;
            }

            window.open(googleUrl, '_blank');

            // Iniciar patrulha no sistema com o total real de targets mapeados na rota
            const totalTargets = dest ? route.length + 1 : 0;
            if (totalTargets > 0) {
                const finalRoute = dest ? [...route, dest] : route;

                // Verifica se é uma Visita Agendada (Lógica de 10 min)
                const scheduledVisitId = localStorage.getItem('active_visit_id');
                const dwellTimeMs = scheduledVisitId ? 600_000 : 120_000; // 10 min vs 2 min

                startPatrolTracking(profile.id, profile.cidade_id || undefined, profile.nome || 'Agente', totalTargets, {
                    dwellTimeMs,
                    scheduledVisitId
                }).then(async () => {
                    setPatrolActive(true);
                    setPatrolModo('assistidas');
                    // Add Rota ao BD
                    try {
                        await supabase.from('rotas_ronda').insert({
                            admin_id: profile.id,
                            cidade_id: profile.cidade_id,
                            assistidas_ids: finalRoute.map(m => m.id),
                            waypoints: finalRoute.map(m => ({ lat: m.lat, lng: m.lng, assistida_id: m.id })),
                            modo: 'assistidas',
                            status: 'ativa',
                            iniciada_em: new Date().toISOString()
                        });
                    } catch (e) {
                        console.error("Falha ao criar log de rotas_ronda:", e);
                    }
                });
            }
        }, (err) => {
            console.error(err);
            alert("Erro ao obter sua localização para gerar a rota.");
        }, { enableHighAccuracy: true });
    };

    const handleTogglePatrol = async () => {
        if (!profile?.id) return;

        if (patrolActive) {
            // Se estiver patrulhando, verifica progresso para encerrar
            const { total, completed } = getPatrolProgress();

            // Administradores comuns precisam bater 100% de check-in para poder encerrar sozinhos.
            if (!isMaster && total > 0 && completed < total) {
                alert(`ATENÇÃO: Você possui assistidas pendentes na sua rota. Faltam ${total - completed} de ${total} check-ins obrigatórios.\nApenas o Coordenador (Master) pode forçar o encerramento antes disso.`);
                return;
            }

            if (confirm(total > 0 && completed < total ? `Atenção Master: faltam ${total - completed} check-in(s). Tem certeza que deseja encerrar a patrulha?` : "Encerrar patrulha atual?")) {
                await stopPatrolTracking(profile.id);
                setPatrolActive(false);

                // Find active route and close it
                try {
                    const { data: routeData } = await supabase
                        .from('rotas_ronda')
                        .select('id')
                        .eq('admin_id', profile.id)
                        .eq('status', 'ativa')
                        .order('created_at', { ascending: false })
                        .limit(1);

                    if (routeData && routeData.length > 0) {
                        await supabase
                            .from('rotas_ronda')
                            .update({
                                status: 'finalizada',
                                finalizada_em: new Date().toISOString()
                            })
                            .eq('id', routeData[0].id);
                    }
                } catch (e) {
                    console.error("Erro fechando rota", e);
                }

                // Limpar contexto de visita agendada
                localStorage.removeItem('active_visit_id');
            }
        } else {
            // Mostrar modal de escolha de modo
            setShowPatrolModeModal(true);
        }
    };

    const startPatrolForMode = async (modo: 'assistidas' | 'postos_fixos') => {
        setShowPatrolModeModal(false);
        if (!profile?.id || !profile?.cidade_id) return;

        if (modo === 'postos_fixos') {
            // Patrulha de postos fixos: usa todos os postos ativos da cidade
            if (postosFixos.length === 0) {
                alert('Nenhum posto fixo cadastrado nesta cidade.');
                return;
            }
            startPatrolWithPostos(postosFixos);
            return;
        }

        // Modo assistidas — Inteligência de Patrulha
        try {
            const { data: config } = await supabase
                .from('configuracao_rondas')
                .select('*')
                .eq('cidade_id', profile.cidade_id)
                .maybeSingle();

            if (config) {
                const now = new Date();
                const currentTime = format(now, "HH:mm:ss");

                const isLunchBreak = currentTime >= config.almoço_inicio && currentTime <= config.almoço_fim;
                const isWithinHours = currentTime >= config.horario_inicio && currentTime <= config.horario_fim && !isLunchBreak;

                if (isLunchBreak) {
                    alert("Não é possível iniciar patrulha agora: Intervalo para Almoço (" + config.almoço_inicio.substring(0, 5) + " às " + config.almoço_fim.substring(0, 5) + ")");
                    return;
                }

                if (!isWithinHours) {
                    alert("Fora do horário de patrulhamento configurado (" + config.horario_inicio.substring(0, 5) + " às " + config.horario_fim.substring(0, 5) + ")");
                    return;
                }

                const cycleHours = config.intervalo_ciclo_horas || 24;
                const cycleStart = new Date(Date.now() - cycleHours * 60 * 60 * 1000).toISOString();
                const { data: cknData } = await supabase
                    .from('checkins_ronda')
                    .select('assistida_id')
                    .eq('cidade_id', profile.cidade_id)
                    .gte('data_hora', cycleStart);

                const visitedIds = Array.from(new Set((cknData || []).map(c => c.assistida_id)));

                const unvisitedMarkers = markers.filter(m =>
                    (m.status === 'valida' || m.status === 'indeterminada' || m.isSos) &&
                    !visitedIds.includes(m.id)
                );

                let pool = unvisitedMarkers;
                if (pool.length === 0) {
                    if (confirm("Todas as assistidas já foram visitadas no ciclo atual. Deseja reiniciar o ciclo?")) {
                        pool = markers.filter(m => m.status === 'valida' || m.status === 'indeterminada' || m.isSos);
                    } else {
                        return;
                    }
                }

                const limit = config.assistidas_por_rota || 5;
                const nextBatch = pool.slice(0, limit);

                if (nextBatch.length === 0) {
                    alert("Nenhuma assistida disponível para patrulha nesta cidade.");
                    return;
                }

                startPatrolWithMarkers(nextBatch);
            } else {
                const validMarkers = markers.filter(m => m.status === 'valida' || m.isSos);
                startPatrolWithMarkers(validMarkers);
            }
        } catch (err) {
            console.error("Erro na inteligência de rota:", err);
            const validMarkers = markers.filter(m => m.status === 'valida' || m.isSos);
            startPatrolWithMarkers(validMarkers);
        }
    };

    return (
        <>
            {!isFullscreen && (
                <div className="header">
                    <h1 className="header-title">Mapa de Monitoramento</h1>
                    <div className="header-actions">
                        <button
                            className="btn btn-secondary btn-icon"
                            onClick={() => setSireneMuted(!sireneMuted)}
                            title={sireneMuted ? "Ativar som de alerta" : "Silenciar alertas"}
                            style={{ marginRight: '0.5rem' }}
                        >
                            {sireneMuted ? <VolumeX size={18} /> : <Volume2 size={18} className="text-primary" />}
                        </button>
                        <button
                            className={`btn btn-sm ${patrolActive ? 'btn-danger' : 'btn-primary'}`}
                            onClick={handleTogglePatrol}
                            style={{ marginRight: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}
                            title={patrolActive ? 'Encerrar Patrulha' : 'Gerar Rota & Iniciar Patrulha'}
                        >
                            {patrolActive ? <Radio size={16} className="spin" /> : <Route size={16} />}
                            {patrolActive
                                ? `Patrulhando ${patrolModo === 'postos_fixos' ? 'Postos' : 'Assistidas'} (Encerrar)`
                                : 'Iniciar Patrulha'}
                        </button>
                        <div className="flex items-center gap-2">
                            <span className="badge badge-success">
                                <span className="status-dot online" style={{ marginRight: 4 }} />
                                {markers.filter((m) => m.status === 'valida').length} válidas
                            </span>
                            <span className="badge badge-info" style={{ background: 'rgba(121, 80, 242, 0.1)', color: '#7950f2' }}>
                                <span className="status-dot" style={{ marginRight: 4, background: '#7950f2' }} />
                                {markers.filter((m) => m.status === 'indeterminada').length} indet.
                            </span>
                            <span className="badge badge-danger">
                                <span className="status-dot sos" style={{ marginRight: 4 }} />
                                {markers.filter((m) => m.isSos).length} SOS
                            </span>
                            <span className="badge badge-neutral">
                                {markers.filter((m) => m.status === 'vencida').length} vencidas
                            </span>
                        </div>
                    </div>
                </div>
            )}

            {/* Banner SOS Ativo */}
            {markers.filter(m => m.isSos).length > 0 && (
                <div style={{
                    background: 'linear-gradient(90deg, #e03131, #c92a2a)',
                    color: 'white',
                    padding: '0.75rem 1.5rem',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '1rem',
                    animation: 'sosPulse 2s ease-in-out infinite',
                    fontWeight: 700,
                    fontSize: 'var(--font-size-sm)',
                    zIndex: 100,
                }}>
                    <AlertTriangle size={20} />
                    🚨 ALERTA SOS ATIVO — {markers.filter(m => m.isSos).map(m => m.name).join(', ')} — Acione a viatura imediatamente!
                    <AlertTriangle size={20} />
                </div>
            )}

            <div className={`map-container ${isFullscreen ? 'fullscreen' : ''}`}>
                <div id="map" ref={mapRef} style={{ width: '100%', height: '100%', borderRadius: isFullscreen ? 0 : '16px', overflow: 'hidden' }} />
                {/* Visualizador de Progresso de Rota Ativa */}
                {patrolActive && (
                    <div style={{
                        position: 'absolute',
                        top: 10, left: '50%',
                        transform: 'translateX(-50%)',
                        zIndex: 1000,
                        background: 'var(--bg-card)',
                        color: 'var(--text-primary)',
                        padding: '0.75rem 1.25rem',
                        borderRadius: '30px',
                        boxShadow: 'var(--shadow-lg)',
                        display: 'flex', alignItems: 'center', gap: '1rem',
                        fontWeight: 600, border: '2px solid var(--primary-500)',
                        backdropFilter: 'blur(10px)'
                    }}>
                        <div className="flex items-center gap-2 text-primary">
                            <Navigation size={18} className="pulse" />
                            <span>Progresso PBs:</span>
                        </div>
                        <div className="badge badge-primary" style={{ fontSize: '1.1rem' }}>
                            {getPatrolProgress().completed} / {getPatrolProgress().total}
                        </div>
                    </div>
                )}

                <div
                    style={{
                        position: 'absolute',
                        top: '1rem',
                        left: '1rem',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.5rem',
                        zIndex: 1000,
                    }}
                >
                    <button className="btn btn-secondary btn-icon" onClick={toggleFullscreen} title="Tela cheia">
                        {isFullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
                    </button>
                    <button className="btn btn-secondary btn-icon" onClick={centerOnUser} title="Minha localização">
                        <Navigation size={18} />
                    </button>
                    <button
                        className={`btn ${mapMode === 'satellite' ? 'btn-primary' : 'btn-secondary'} btn-icon`}
                        onClick={() => setMapMode(prev => prev === 'street' ? 'satellite' : 'street')}
                        title="Vista Satélite"
                    >
                        {mapMode === 'satellite' ? <MapIcon size={18} /> : <Globe size={18} />}
                    </button>
                    {(patrolActive || !!sosTrackingId) && (
                        <button
                            className={`btn ${isFollowingOperator ? 'btn-primary' : 'btn-secondary'} btn-icon`}
                            onClick={() => {
                                setIsFollowingOperator(!isFollowingOperator);
                                if (!isFollowingOperator) {
                                    // Reset bearing when turning off follow if needed
                                    (mapInstanceRef.current as any)?.setBearing(0);
                                }
                            }}
                            title="Seguir Operador (GPS)"
                        >
                            <Compass size={18} className={isFollowingOperator ? "pulse" : ""} />
                        </button>
                    )}
                    <button className="btn btn-secondary btn-icon" onClick={() => setShowPanel(!showPanel)} title="Painel">
                        <Layout size={18} />
                    </button>
                    {routeActive && (
                        <button
                            className="btn btn-danger btn-icon"
                            onClick={clearRoute}
                            title="Limpar rota"
                        >
                            <X size={18} />
                        </button>
                    )}
                </div>

                {/* Side/Bottom Panel */}
                {showPanel && (
                    <div className="map-panel">
                        <div
                            className="flex items-center justify-between"
                            style={{ cursor: 'pointer', userSelect: 'none' }}
                            onClick={() => setLegendExpanded(!legendExpanded)}
                        >
                            <h3 style={{ fontWeight: 700, fontSize: 'var(--font-size-base)', margin: 0 }}>
                                Legendas
                            </h3>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                                {legendExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                                <button className="btn btn-ghost btn-icon" onClick={(e) => { e.stopPropagation(); setShowPanel(false); }}>
                                    <X size={16} />
                                </button>
                            </div>
                        </div>

                        {legendExpanded && <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginTop: '1rem' }}>
                            <div className="flex items-center gap-2">
                                <div style={{
                                    width: 16, height: 16, borderRadius: '50%',
                                    background: 'var(--map-valida)', border: '2px solid white',
                                    boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                                }} />
                                <span className="text-sm">Medida válida</span>
                            </div>
                            <div className="flex items-center gap-2">
                                <div style={{
                                    width: 16, height: 16, borderRadius: '50%',
                                    background: 'var(--map-vencida)', border: '2px solid white',
                                    boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                                }} />
                                <span className="text-sm">Medida vencida</span>
                            </div>
                            <div className="flex items-center gap-2">
                                <div style={{
                                    width: 16, height: 16, borderRadius: '50%',
                                    background: 'var(--map-indeterminada)', border: '2px solid white',
                                    boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                                }} />
                                <span className="text-sm">Medida indeterminada</span>
                            </div>
                            <div className="flex items-center gap-2">
                                <div style={{
                                    width: 16, height: 16, borderRadius: '50%',
                                    background: 'var(--map-sos)', border: '2px solid white',
                                    boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                                    animation: 'sosPulse 1s ease-in-out infinite',
                                }} />
                                <span className="text-sm">SOS Ativo</span>
                            </div>
                            <div className="flex items-center gap-2">
                                <div style={{
                                    width: 16, height: 16, borderRadius: '50%',
                                    background: '#f59f00', border: '2px solid white',
                                    boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                                }} />
                                <span className="text-sm">Selecionada / Foco</span>
                            </div>
                            <div className="flex items-center gap-2">
                                <div style={{
                                    width: 16, height: 16, borderRadius: '50%',
                                    background: '#1098ad', border: '2px solid white',
                                    boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                                }} />
                                <span className="text-sm">Localização Temporária</span>
                            </div>
                            <div className="flex items-center gap-2">
                                <div style={{
                                    width: 16, height: 16, borderRadius: '4px',
                                    background: 'linear-gradient(135deg,#20c997,#12b886)', border: '2px solid white',
                                    boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    fontSize: '8px',
                                }} />
                                <span className="text-sm">Posto Fixo</span>
                            </div>


                        </div>}

                        {/* Selected marker with route options */}
                        {selectedMarker && (
                            <div style={{
                                marginTop: '1rem', padding: '0.75rem',
                                background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)',
                            }}>
                                <div style={{ fontWeight: 700, marginBottom: '0.25rem' }}>
                                    {selectedMarker.name}
                                </div>
                                <div className="text-xs text-muted flex items-center gap-1">
                                    <MapPin size={12} />
                                    {selectedMarker.endereco}
                                </div>
                                <div className="text-xs text-muted" style={{ marginTop: '0.25rem' }}>
                                    📍 {selectedMarker.lat.toFixed(4)}, {selectedMarker.lng.toFixed(4)}
                                </div>
                                <p className="text-sm mb-4">
                                    <span style={{ color: 'var(--text-muted)' }}>Status da Medida:</span><br />
                                    <span style={{
                                        color: selectedMarker.status === 'valida' ? 'var(--success-500)' :
                                            selectedMarker.status === 'vencida' ? 'var(--danger-500)' : '#7950f2',
                                        fontWeight: 700
                                    }}>
                                        {selectedMarker.status === 'valida' ? '✓ Ativa / Válida' :
                                            selectedMarker.status === 'vencida' ? '✕ Vencida' : '∞ Indeterminada'}
                                    </span>
                                </p>
                                <span
                                    className={`badge mt-1 badge-${selectedMarker.isSos
                                        ? 'danger'
                                        : selectedMarker.status === 'vencida'
                                            ? 'neutral'
                                            : 'success'
                                        }`}
                                >
                                    {selectedMarker.isSos
                                        ? 'SOS Ativo'
                                        : selectedMarker.status === 'vencida'
                                            ? 'Vencida'
                                            : 'Válida'}
                                </span>

                                {/* Botões Ação SOS */}
                                {selectedMarker.isSos && selectedMarker.sosId && (
                                    <div style={{ marginTop: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                        {/* Iniciar Atendimento */}
                                        {(selectedMarker.sosStatus === 'ativo' || selectedMarker.sosStatus === 'confirmado') && sosTrackingId !== selectedMarker.sosId && (
                                            <button
                                                className="btn btn-sm w-full"
                                                style={{
                                                    background: 'var(--primary-500)',
                                                    color: 'white',
                                                    border: 'none',
                                                    justifyContent: 'center',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    gap: '0.5rem'
                                                }}
                                                onClick={() => {
                                                    if (confirm('Assumir e iniciar deslocamento para esta ocorrência?')) {
                                                        const id = selectedMarker.sosId!;
                                                        const lat = selectedMarker.lat;
                                                        const lng = selectedMarker.lng;

                                                        handleUpdateStatus(id, 'em_deslocamento');
                                                        targetSosCoords.current = { lat, lng };
                                                        setSosTrackingId(id);
                                                        setNavChoiceCoords({ lat, lng });
                                                        setShowNavChoice(true);
                                                    }
                                                }}
                                                title="Iniciar Deslocamento"
                                            >
                                                <Play size={14} /> Atender S.O.S (Iniciar)
                                            </button>
                                        )}

                                        {(selectedMarker.sosStatus === 'em_deslocamento' || sosTrackingId === selectedMarker.sosId) && (
                                            selectedMarker.sosAdminId === profile?.id || sosTrackingId === selectedMarker.sosId ? (
                                                <div className="btn btn-sm w-full" style={{ background: 'var(--warning-500)', color: 'white', justifyContent: 'center' }}>
                                                    <Navigation size={14} /> Em Deslocamento...
                                                </div>
                                            ) : (
                                                <div className="btn btn-sm w-full" style={{ background: 'var(--bg-tertiary)', color: 'var(--text-muted)', justifyContent: 'center', cursor: 'not-allowed' }}>
                                                    <Navigation size={14} /> Em Atendimento
                                                </div>
                                            )
                                        )}

                                        {selectedMarker.sosStatus === 'no_local' && selectedMarker.sosAdminId === profile?.id && (
                                            selectedMarker.sosChegouLocalEm && (currentTime - new Date(selectedMarker.sosChegouLocalEm).getTime() >= 60000) ? (
                                                <button
                                                    className="btn btn-sm w-full"
                                                    style={{ background: 'var(--success-500)', color: 'white', justifyContent: 'center' }}
                                                    onClick={() => navigate('/sos')}
                                                >
                                                    <FileText size={14} /> Fazer Relatório & Encerrar
                                                </button>
                                            ) : (
                                                <div className="btn btn-sm w-full" style={{ background: 'var(--bg-tertiary)', color: 'var(--text-muted)', justifyContent: 'center', cursor: 'wait' }}>
                                                    ⏳ Aguardando liberação do relatório ({selectedMarker.sosChegouLocalEm ? Math.max(0, 60 - Math.floor((currentTime - new Date(selectedMarker.sosChegouLocalEm).getTime()) / 1000)) : 60}s)
                                                </div>
                                            )
                                        )}

                                        {/* Master: Encerrar direto */}
                                        {isMaster && (
                                            <button
                                                className="btn btn-sm w-full"
                                                style={{
                                                    background: 'var(--success-500)',
                                                    color: 'white',
                                                    border: 'none',
                                                    justifyContent: 'center',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    gap: '0.5rem'
                                                }}
                                                onClick={() => handleOpenReport(selectedMarker.sosId!)}
                                                title="Encerrar SOS diretamente (Master)"
                                            >
                                                <CheckCircle size={14} /> Encerrar S.O.S (Master)
                                            </button>
                                        )}
                                    </div>
                                )}

                                {/* Route Buttons */}
                                <div style={{
                                    display: 'flex', flexDirection: 'column', gap: '0.5rem',
                                    marginTop: '0.75rem', paddingTop: '0.75rem',
                                    borderTop: '1px solid var(--border-color)',
                                }}>
                                    <button
                                        className="btn btn-primary btn-sm w-full"
                                        onClick={() => handleObterRota(selectedMarker)}
                                        style={{ justifyContent: 'center' }}
                                    >
                                        <Navigation size={14} />
                                        Obter Rota
                                    </button>
                                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                                        <button
                                            className="btn btn-secondary btn-sm"
                                            style={{ flex: 1, justifyContent: 'center', fontSize: 'var(--font-size-xs)' }}
                                            onClick={() => window.open(
                                                `https://www.google.com/maps/dir/?api=1&destination=${selectedMarker.lat},${selectedMarker.lng}`,
                                                '_blank'
                                            )}
                                        >
                                            <ExternalLink size={12} />
                                            Google Maps
                                        </button>
                                        <button
                                            className="btn btn-secondary btn-sm"
                                            style={{ flex: 1, justifyContent: 'center', fontSize: 'var(--font-size-xs)' }}
                                            onClick={() => window.open(
                                                `https://www.waze.com/ul?ll=${selectedMarker.lat},${selectedMarker.lng}&navigate=yes`,
                                                '_blank'
                                            )}
                                        >
                                            <Route size={12} />
                                            Waze
                                        </button>
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* Modal de Relatório SOS (from Map) */}
            {showReportModal && (
                <div className="modal-overlay" onClick={() => setShowReportModal(false)} style={{ zIndex: 9999 }}>
                    <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 520 }}>
                        <div className="modal-header">
                            <h2 className="modal-title">Relatório de Ocorrência SOS</h2>
                            <button className="btn btn-ghost btn-icon" onClick={() => setShowReportModal(false)}>
                                <X size={18} />
                            </button>
                        </div>
                        <div className="modal-body">
                            <p className="text-sm text-muted" style={{ marginBottom: '1rem' }}>
                                Descreva o que foi encontrado no local, a situação da assistida, providências tomadas e demais observações relevantes.
                            </p>
                            <div className="form-group">
                                <label className="form-label">Relatório da Ocorrência *</label>
                                <textarea
                                    className="form-input"
                                    style={{ minHeight: '180px', resize: 'vertical' }}
                                    placeholder="Ex: Pelo mapa constatou-se que a ocorrência..."
                                    value={reportText}
                                    onChange={(e) => setReportText(e.target.value)}
                                    autoFocus
                                />
                            </div>
                            <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1.5rem' }}>
                                <button
                                    className="btn btn-secondary"
                                    style={{ flex: 1, justifyContent: 'center' }}
                                    onClick={() => setShowReportModal(false)}
                                >
                                    Cancelar
                                </button>
                                <button
                                    className="btn btn-success"
                                    style={{ flex: 2, justifyContent: 'center' }}
                                    disabled={isSavingReport || !reportText.trim()}
                                    onClick={handleSubmitReport}
                                >
                                    <CheckCircle size={16} />
                                    {isSavingReport ? 'Encerrando...' : 'Encerrar SOS com Relatório'}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal de Relatório PB Rondas */}
            {showPBReportModal && (
                <div className="modal-overlay" onClick={() => setShowPBReportModal(false)} style={{ zIndex: 9999 }}>
                    <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 520 }}>
                        <div className="modal-header">
                            <h2 className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                <CheckCircle size={20} className="text-success" /> Relatório de PB (Ronda Auto)
                            </h2>
                            <button className="btn btn-ghost btn-icon" onClick={() => setShowPBReportModal(false)}>
                                <X size={18} />
                            </button>
                        </div>
                        <div className="modal-body">
                            <p className="text-sm text-muted" style={{ marginBottom: '1rem' }}>
                                A patrulha permaneceu no raio da assistida durante o tempo hábil estabelecido. Preencha o relatório da visita.
                            </p>
                            <div className="form-group">
                                <label className="form-label">Relatório da Visita/PB *</label>
                                <textarea
                                    className="form-input"
                                    style={{ minHeight: '140px', resize: 'vertical' }}
                                    placeholder="Descreva se o local estava tranquilo, se visualizou o agressor ou fez contato..."
                                    value={pbReportText}
                                    onChange={(e) => setPbReportText(e.target.value)}
                                    autoFocus
                                />
                            </div>
                            <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1.5rem' }}>
                                <button
                                    className="btn btn-secondary"
                                    style={{ flex: 1, justifyContent: 'center' }}
                                    onClick={() => setShowPBReportModal(false)}
                                >
                                    Pular
                                </button>
                                <button
                                    className="btn btn-success"
                                    style={{ flex: 2, justifyContent: 'center' }}
                                    disabled={isSavingPBReport || !pbReportText.trim()}
                                    onClick={handleSubmitPBReport}
                                >
                                    <CheckCircle size={16} />
                                    {isSavingPBReport ? 'Salvando...' : 'Salvar Relatório de Visita'}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
            {/* Modal de Escolha de Navegação SOS */}
            {showNavChoice && navChoiceCoords && (
                <div className="modal-overlay" onClick={() => setShowNavChoice(false)} style={{ zIndex: 10000 }}>
                    <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 400, textAlign: 'center' }}>
                        <div className="modal-header" style={{ justifyContent: 'center' }}>
                            <h2 className="modal-title">Iniciar Navegação</h2>
                        </div>
                        <div className="modal-body">
                            <p className="text-sm text-muted mb-4">
                                Escolha o aplicativo para navegar até o local da ocorrência:
                            </p>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                                <a
                                    href={navChoiceRoute || `https://www.google.com/maps/dir/?api=1&destination=${navChoiceCoords.lat},${navChoiceCoords.lng}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="btn btn-primary"
                                    style={{ height: '54px', fontSize: '1.1rem', justifyContent: 'center', background: '#4285F4' }}
                                    onClick={() => {
                                        setShowNavChoice(false);
                                        setNavChoiceRoute(null);
                                    }}
                                >
                                    <MapPin size={24} /> Google Maps
                                </a>
                                <a
                                    href={`https://www.waze.com/ul?ll=${navChoiceCoords.lat},${navChoiceCoords.lng}&navigate=yes`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="btn btn-primary"
                                    style={{ height: '54px', fontSize: '1.1rem', justifyContent: 'center', background: '#33CCFF' }}
                                    onClick={() => {
                                        setShowNavChoice(false);
                                        setNavChoiceRoute(null);
                                    }}
                                >
                                    <Navigation size={24} /> Waze
                                </a>
                                <button
                                    className="btn btn-ghost"
                                    onClick={() => {
                                        setShowNavChoice(false);
                                        setNavChoiceRoute(null);
                                    }}
                                    style={{ marginTop: '0.5rem' }}
                                >
                                    Ficar apenas no Mapa do Sistema
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal de Escolha de Modo de Patrulha */}
            {showPatrolModeModal && (
                <div style={{
                    position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                    background: 'rgba(0,0,0,0.5)', zIndex: 10000,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>
                    <div style={{
                        background: 'var(--bg-card)', borderRadius: 'var(--radius-lg)',
                        padding: '1.5rem', maxWidth: '380px', width: '90%',
                        boxShadow: 'var(--shadow-xl)',
                    }}>
                        <h3 style={{ fontWeight: 700, fontSize: '1.1rem', marginBottom: '1rem', textAlign: 'center' }}>
                            Escolha o modo da patrulha
                        </h3>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                            <button
                                className="btn btn-primary"
                                style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '1rem', justifyContent: 'flex-start' }}
                                onClick={() => startPatrolForMode('assistidas')}
                            >
                                <Users size={22} />
                                <div style={{ textAlign: 'left' }}>
                                    <div style={{ fontWeight: 700 }}>Patrulha de Assistidas</div>
                                    <div style={{ fontSize: '0.75rem', opacity: 0.8, marginTop: 2 }}>Rota com check-ins automáticos</div>
                                </div>
                            </button>
                            <button
                                className="btn"
                                style={{
                                    display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '1rem', justifyContent: 'flex-start',
                                    background: 'linear-gradient(135deg, #20c997, #12b886)', color: 'white', border: 'none',
                                }}
                                onClick={() => startPatrolForMode('postos_fixos')}
                            >
                                <Building2 size={22} />
                                <div style={{ textAlign: 'left' }}>
                                    <div style={{ fontWeight: 700 }}>Patrulha de Postos Fixos</div>
                                    <div style={{ fontSize: '0.75rem', opacity: 0.8, marginTop: 2 }}>Navegação para postos cadastrados</div>
                                </div>
                            </button>
                        </div>
                        <button
                            className="btn btn-secondary w-full"
                            style={{ marginTop: '1rem' }}
                            onClick={() => setShowPatrolModeModal(false)}
                        >
                            Cancelar
                        </button>
                    </div>
                </div>
            )}
        </>
    );
}
