import L from 'leaflet';

export interface AdminProgressInfo {
    visited?: number;
    total?: number;
    cycle?: number;
    dwellStart?: string | null;
    dwellRequiredS?: number;
    targetName?: string | null;
    isPaused?: boolean;
}

export function hasFiniteCoordinates(lat: unknown, lng: unknown): boolean {
    return Number.isFinite(Number(lat)) && Number.isFinite(Number(lng));
}

export function isZeroCoordinate(lat: unknown, lng: unknown): boolean {
    return Number(lat) === 0 && Number(lng) === 0;
}

export function buildProgressHtml(progress: AdminProgressInfo | null): string {
    if (!progress || (!progress.total && !progress.dwellStart)) return '';

    const parts: string[] = [];
    if (progress.total && progress.total > 0) {
        parts.push(`C${progress.cycle || 1}: ${progress.visited || 0}/${progress.total}`);
    }

    if (progress.dwellStart && progress.dwellRequiredS && !progress.isPaused) {
        const elapsed = Math.floor((Date.now() - new Date(progress.dwellStart).getTime()) / 1000);
        const remaining = Math.max(0, progress.dwellRequiredS - elapsed);
        parts.push(`⏱${remaining}s`);
    }

    if (parts.length === 0) return '';

    return `<div style="
        position:absolute;top:-42px;left:50%;transform:translateX(-50%);
        background:rgba(0,0,0,0.8);color:#4dabf7;padding:2px 6px;
        border-radius:3px;font-size:9px;font-weight:700;
        white-space:nowrap;pointer-events:none;
        box-shadow:0 2px 4px rgba(0,0,0,0.3);
        font-family:monospace;
    ">${parts.join(' | ')}</div>`;
}

export function createCustomIcon(
    fotoUrl: string | null,
    status: string,
    isSos: boolean,
    isFocused: boolean,
    nome?: string,
    anchorOffsetX: number = 0,
    anchorOffsetY: number = 0,
    isPatrolTarget: boolean = false,
    isInactive: boolean = false,
): L.DivIcon {
    const inactiveStyle = isInactive ? 'opacity: 0.4; filter: grayscale(60%);' : '';
    const color = isPatrolTarget ? '#f59f00' : isSos ? 'var(--map-sos)' : status === 'valida' ? 'var(--map-valida)' : status === 'indeterminada' ? 'var(--map-indeterminada)' : 'var(--map-vencida)';
    const pulse = isSos || isPatrolTarget;
    const pulseClass = pulse ? 'sos-pulse' : '';
    const scale = isFocused ? 'transform: scale(1.2);' : '';
    const bgAttr = fotoUrl
        ? `background: url('${fotoUrl}') center/cover;`
        : `background: #f8f9fa; display:flex; align-items:center; justify-content:center;`;
    const svgIcon = !fotoUrl ? `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="${isPatrolTarget ? '#f59f00' : color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>` : '';
    const labelHtml = nome ? `<div style="
        position: absolute;
        top: -24px;
        left: 50%;
        transform: translateX(-50%);
        background: rgba(0, 0, 0, 0.75);
        color: white;
        padding: 2px 8px;
        border-radius: 4px;
        font-size: 11px;
        font-weight: 600;
        white-space: nowrap;
        pointer-events: none;
        box-shadow: 0 2px 4px rgba(0,0,0,0.3);
    ">${nome}</div>` : '';

    return L.divIcon({
        className: 'custom-marker',
        html: `<div style="position: relative; ${inactiveStyle}">
      ${labelHtml}
      <div style="
      width: 36px; height: 36px;
      ${bgAttr}
      border: 3px solid ${isPatrolTarget ? '#f59f00' : color};
      border-radius: 50%;
      box-shadow: 0 0 0 2px white, 0 3px 8px rgba(0,0,0,0.3);
      transition: transform 0.2s;
      ${scale}
      ${pulse ? 'animation: sosPulse 1s ease-in-out infinite;' : ''}
    " class="${pulseClass}">${svgIcon}</div>
    </div>`,
        iconSize: [36, 36],
        iconAnchor: [18 + anchorOffsetX, 18 + anchorOffsetY],
        popupAnchor: [0, -18],
    });
}

export function createAdminIcon(
    nome: string,
    isCurrentUser: boolean = false,
    isPaused: boolean = false,
    progress: AdminProgressInfo | null = null,
    direcao: number = 0,
    velocidade: number = 0,
): L.DivIcon {
    const displayName = isCurrentUser ? 'Você' : nome;
    const bgColor = isPaused ? 'rgba(250, 82, 82, 0.9)' : 'rgba(25, 113, 194, 0.9)';
    const gradientColor = isPaused ? 'linear-gradient(135deg,#fa5252,#e03131)' : 'linear-gradient(135deg,#1971c2,#1864ab)';
    const statusLabel = isPaused ? '⏸️ PAUSADO' : '';
    const progressHtml = progress ? buildProgressHtml(progress) : '';

    return L.divIcon({
        className: 'admin-patrol-icon',
        html: `<div style="position: relative;">
            ${progressHtml}
            <div style="
                position: absolute;
                top: -24px;
                left: 50%;
                transform: translateX(-50%);
                background: ${bgColor};
                color: white;
                padding: 2px 8px;
                border-radius: 4px;
                font-size: 11px;
                font-weight: 600;
                white-space: nowrap;
                pointer-events: none;
                box-shadow: 0 2px 4px rgba(0,0,0,0.3);
            ">${displayName}</div>
            ${statusLabel ? `<div style="
                position: absolute;
                top: -58px;
                left: 50%;
                transform: translateX(-50%);
                background: rgba(250, 82, 82, 0.95);
                color: white;
                padding: 2px 6px;
                border-radius: 3px;
                font-size: 9px;
                font-weight: 700;
                white-space: nowrap;
                pointer-events: none;
                box-shadow: 0 2px 4px rgba(0,0,0,0.3);
            ">${statusLabel}</div>` : ''}
            <div style="
                width:36px;height:36px;border-radius:50%;
                background:${gradientColor};
                border:3px solid #fff;
                box-shadow:0 2px 8px rgba(0,0,0,0.4);
                display:flex;align-items:center;justify-content:center;
                color:white;font-size:18px;
                animation:${isPaused ? 'none' : 'adminPulse 2s ease-in-out infinite'};
                opacity:${isPaused ? '0.7' : '1'};
                transform: rotate(${direcao}deg);
                transition: transform 0.5s ease-out;
            ">
                <span style="transform: rotate(${-direcao}deg); display: inline-block;">🚔</span>
                ${velocidade > 5 ? `
                <div style="position: absolute; bottom: -12px; font-size: 9px; background: rgba(0,0,0,0.6); color: white; padding: 0 4px; border-radius: 4px;">
                    ${Math.round(velocidade)} km/h
                </div>` : ''}
            </div>
        </div>`,
        iconSize: [36, 36],
        iconAnchor: [18, 18],
        popupAnchor: [0, -20],
    });
}

export function createAdminIconOffset(
    nome: string,
    isCurrentUser: boolean = false,
    isPaused: boolean = false,
    progress: AdminProgressInfo | null = null,
    direcao: number = 0,
    velocidade: number = 0,
): L.DivIcon {
    const displayName = isCurrentUser ? 'Você' : nome;
    const bgColor = isPaused ? 'rgba(250, 82, 82, 0.9)' : 'rgba(25, 113, 194, 0.9)';
    const gradientColor = isPaused ? 'linear-gradient(135deg,#fa5252,#e03131)' : 'linear-gradient(135deg,#1971c2,#1864ab)';
    const statusLabel = isPaused ? '⏸️ PAUSADO' : '';
    const progressHtml = progress ? buildProgressHtml(progress) : '';

    return L.divIcon({
        className: 'admin-patrol-icon offset',
        html: `<div style="position: relative;">
            ${progressHtml}
            <div style="
                position: absolute;
                top: -22px;
                left: 50%;
                transform: translateX(-50%);
                background: ${bgColor};
                color: white;
                padding: 2px 6px;
                border-radius: 4px;
                font-size: 10px;
                font-weight: 600;
                white-space: nowrap;
                pointer-events: none;
                box-shadow: 0 2px 4px rgba(0,0,0,0.3);
            ">${displayName}</div>
            ${statusLabel ? `<div style="
                position: absolute;
                top: -56px;
                left: 50%;
                transform: translateX(-50%);
                background: rgba(250, 82, 82, 0.95);
                color: white;
                padding: 2px 5px;
                border-radius: 3px;
                font-size: 8px;
                font-weight: 700;
                white-space: nowrap;
                pointer-events: none;
                box-shadow: 0 2px 4px rgba(0,0,0,0.3);
            ">${statusLabel}</div>` : ''}
            <div style="
                width:32px;height:32px;border-radius:50%;
                background:${gradientColor};
                border:2px solid #fff;
                box-shadow:0 2px 8px rgba(0,0,0,0.4);
                display:flex;align-items:center;justify-content:center;
                color:white;font-size:16px;
                animation:${isPaused ? 'none' : 'adminPulse 2s ease-in-out infinite'};
                opacity:${isPaused ? '0.7' : '1'};
                transform: rotate(${direcao}deg);
                transition: transform 0.5s ease-out;
            ">
                <span style="transform: rotate(${-direcao}deg); display: inline-block;">🚓</span>
                ${velocidade > 5 ? `
                <div style="position: absolute; bottom: -11px; font-size: 8px; background: rgba(0,0,0,0.6); color: white; padding: 0 3px; border-radius: 4px;">
                    ${Math.round(velocidade)} km/h
                </div>` : ''}
            </div>
        </div>`,
        iconSize: [32, 32],
        iconAnchor: [-15, 40],
        popupAnchor: [20, -40],
    });
}

export function mapBottomOffset(base: number | string): string {
    if (typeof base === 'number') {
        return `calc(${base}px + env(safe-area-inset-bottom, 0px) + 18px)`;
    }
    return `calc(${base} + env(safe-area-inset-bottom, 0px) + 18px)`;
}
