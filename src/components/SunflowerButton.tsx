import React from 'react';

interface SunflowerButtonProps {
    progress: number;
    isTriggering: boolean;
    disabled: boolean;
    onStart: (e: any) => void;
    onEnd: () => void;
}

export default function SunflowerButton({ progress, isTriggering, disabled, onStart, onEnd }: SunflowerButtonProps) {
    // 12 petals. Each covers ~8.33% of progress.
    const petalCount = 12;

    const renderPetals = () => {
        const petals = [];

        // Background layer (smaller petals)
        for (let i = 0; i < petalCount; i++) {
            const angle = (i * 360) / petalCount + 15; // Offset by 15 degrees
            const isFilled = progress >= ((i + 1) / petalCount) * 100 * 0.9; // Fill slightly earlier

            petals.push(
                <path
                    key={`small-${i}`}
                    d="M120,85 Q130,55 120,35 Q110,55 120,85"
                    fill={disabled ? "rgba(80, 80, 80, 0.1)" : (isFilled ? "#F59F00" : "rgba(235, 145, 0, 0.35)")}
                    stroke={disabled ? "rgba(80, 80, 80, 0.2)" : (isFilled ? "#E67E22" : "rgba(210, 110, 20, 0.25)")}

                    strokeWidth="0.5"
                    transform={`rotate(${angle}, 120, 120)`}
                    style={{
                        transition: 'none',
                        filter: isFilled && !disabled ? 'drop-shadow(0 0 2px rgba(245, 159, 0, 0.4))' : 'none'
                    }}
                />
            );
        }

        // Foreground layer (main petals)
        for (let i = 0; i < petalCount; i++) {
            const angle = (i * 360) / petalCount;
            const isFilled = progress >= ((i + 1) / petalCount) * 100;

            petals.push(
                <path
                    key={`main-${i}`}
                    d="M120,80 Q135,40 120,20 Q105,40 120,80"
                    fill={disabled ? "rgba(100, 100, 100, 0.1)" : (isFilled ? "#FFD700" : "rgba(245, 200, 0, 0.4)")}
                    stroke={disabled ? "rgba(100, 100, 100, 0.2)" : (isFilled ? "#F59F00" : "rgba(230, 150, 0, 0.3)")}
                    strokeWidth="1"
                    transform={`rotate(${angle}, 120, 120)`}
                    style={{
                        transition: 'none',
                        filter: isFilled && !disabled ? 'drop-shadow(0 0 4px rgba(255, 215, 0, 0.6))' : 'none'
                    }}
                />
            );
        }
        return petals;
    };

    return (
        <div
            style={{
                position: 'relative',
                width: '280px',
                height: '280px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: disabled ? 'not-allowed' : 'pointer',
                userSelect: 'none',
                WebkitUserSelect: 'none',
                touchAction: 'none',
            }}
            onTouchStart={onStart}
            onTouchEnd={onEnd}
            onTouchCancel={onEnd}
            onMouseDown={onStart}
            onMouseUp={onEnd}
            onMouseLeave={onEnd}
            onContextMenu={(e) => e.preventDefault()}
        >
            {/* Pulsating background effect when pressing */}
            {progress > 0 && (
                <div style={{
                    position: 'absolute',
                    width: '200px',
                    height: '200px',
                    borderRadius: '50%',
                    background: 'rgba(255, 215, 0, 0.2)',
                    animation: 'pulse 1.5s infinite ease-in-out',
                    zIndex: 0
                }} />
            )}

            <svg
                viewBox="0 0 240 240"
                style={{
                    width: '100%',
                    height: '100%',
                    pointerEvents: 'none',
                }}
            >
                <defs>
                    <radialGradient id="centerGradient" cx="50%" cy="50%" r="50%">
                        <stop offset="0%" stopColor="#5D4037" />
                        <stop offset="100%" stopColor="#3E2723" />
                    </radialGradient>
                    <filter id="glow">
                        <feGaussianBlur stdDeviation="2.5" result="coloredBlur" />
                        <feMerge>
                            <feMergeNode in="coloredBlur" />
                            <feMergeNode in="SourceGraphic" />
                        </feMerge>
                    </filter>
                </defs>

                {/* Event Capture Area */}
                <rect width="240" height="240" fill="transparent" />

                {/* Petals */}
                <g filter={progress > 90 ? "url(#glow)" : "none"}>
                    {renderPetals()}
                </g>

                {/* Disc Center */}
                <circle
                    cx="120"
                    cy="120"
                    r="45"
                    fill={disabled ? "#777" : "url(#centerGradient)"}
                    stroke={disabled ? "#555" : "#2D1B18"}
                    strokeWidth="2"
                    style={{
                        transition: 'transform 0.1s ease',
                        transform: progress > 0 ? 'scale(1.05)' : 'scale(1)',
                        transformOrigin: '120px 120px'
                    }}
                />

                {/* Seed Texture */}
                <circle cx="120" cy="120" r="35" fill="none" stroke="rgba(0,0,0,0.2)" strokeWidth="1" strokeDasharray="2 4" />
                <circle cx="120" cy="120" r="25" fill="none" stroke="rgba(0,0,0,0.1)" strokeWidth="1" strokeDasharray="3 5" />
            </svg>

            <style>{`
                @keyframes pulse {
                    0% { transform: scale(1); opacity: 0.8; }
                    50% { transform: scale(1.2); opacity: 0.3; }
                    100% { transform: scale(1); opacity: 0.8; }
                }
            `}</style>
        </div>
    );
}
