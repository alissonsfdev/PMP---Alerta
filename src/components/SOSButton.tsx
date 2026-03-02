import { useState, useRef, useCallback, useEffect } from 'react';
import { Flower2 } from 'lucide-react';

interface SOSButtonProps {
    onActivate: () => void;
    onDeactivate?: () => void;
    isActive?: boolean;
}

export default function SOSButton({ onActivate, onDeactivate, isActive = false }: SOSButtonProps) {
    const [pressing, setPressing] = useState(false);
    const [progress, setProgress] = useState(0);
    const timerRef = useRef<number | null>(null);
    const startRef = useRef<number>(0);

    const HOLD_DURATION = 2000; // 2 seconds

    const startPress = useCallback(() => {
        if (isActive) {
            onDeactivate?.();
            return;
        }
        setPressing(true);
        startRef.current = Date.now();

        const update = () => {
            const elapsed = Date.now() - startRef.current;
            const p = Math.min(elapsed / HOLD_DURATION, 1);
            setProgress(p);

            if (p >= 1) {
                setPressing(false);
                setProgress(0);
                onActivate();
                return;
            }
            timerRef.current = requestAnimationFrame(update);
        };
        timerRef.current = requestAnimationFrame(update);
    }, [isActive, onActivate, onDeactivate]);

    const endPress = useCallback(() => {
        setPressing(false);
        setProgress(0);
        if (timerRef.current) {
            cancelAnimationFrame(timerRef.current);
            timerRef.current = null;
        }
    }, []);

    useEffect(() => {
        return () => {
            if (timerRef.current) cancelAnimationFrame(timerRef.current);
        };
    }, []);

    const circumference = 2 * Math.PI * 40;
    const dashOffset = circumference * (1 - progress);

    return (
        <div
            className={`sos-button ${isActive ? 'active' : ''}`}
            onMouseDown={startPress}
            onMouseUp={endPress}
            onMouseLeave={endPress}
            onTouchStart={startPress}
            onTouchEnd={endPress}
            role="button"
            aria-label={isActive ? 'SOS Ativo - Toque para cancelar' : 'Pressione por 2 segundos para SOS'}
            tabIndex={0}
        >
            {/* Progress Circle */}
            {pressing && (
                <svg className="sos-progress-ring" viewBox="0 0 88 88">
                    <circle
                        cx="44"
                        cy="44"
                        r="40"
                        style={{
                            strokeDasharray: circumference,
                            strokeDashoffset: dashOffset,
                            transform: 'rotate(-90deg)',
                            transformOrigin: 'center',
                            transition: 'none',
                        }}
                    />
                </svg>
            )}

            {/* Icon */}
            <div className="sos-icon">
                <Flower2 size={32} />
            </div>
        </div>
    );
}
