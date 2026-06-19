import { useState, useEffect, useRef, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { MapPin, Eye, EyeOff } from 'lucide-react';
import useAuthStore from '../store/authStore';

const MAX_ATTEMPTS = 3;
const LOCKOUT_MS = 30_000;

export default function LoginPage() {
    const navigate = useNavigate();
    const { login, profile } = useAuthStore();
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const [failedAttempts, setFailedAttempts] = useState(() => {
        const saved = sessionStorage.getItem('pmp.login.fails');
        return saved ? parseInt(saved, 10) || 0 : 0;
    });
    const [lockedUntil, setLockedUntil] = useState(() => {
        const saved = sessionStorage.getItem('pmp.login.lockedUntil');
        return saved ? parseInt(saved, 10) || 0 : 0;
    });
    const [lockCountdown, setLockCountdown] = useState(0);
    const lockTimer = useRef<ReturnType<typeof setInterval> | null>(null);

    useEffect(() => {
        const now = Date.now();
        if (lockedUntil > now) {
            setLockCountdown(Math.ceil((lockedUntil - now) / 1000));
            lockTimer.current = setInterval(() => {
                const remaining = Math.ceil((lockedUntil - Date.now()) / 1000);
                if (remaining <= 0) {
                    setLockCountdown(0);
                    setLockedUntil(0);
                    sessionStorage.removeItem('pmp.login.lockedUntil');
                    if (lockTimer.current) clearInterval(lockTimer.current);
                } else {
                    setLockCountdown(remaining);
                }
            }, 1000);
        } else if (lockedUntil > 0) {
            setLockedUntil(0);
            sessionStorage.removeItem('pmp.login.lockedUntil');
        }
        return () => { if (lockTimer.current) clearInterval(lockTimer.current); };
    }, [lockedUntil]);

    function withTimeout<T>(promise: Promise<T>, ms = 12000): Promise<T> {
        return new Promise<T>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('timeout')), ms);
            promise
                .then((value) => {
                    clearTimeout(timer);
                    resolve(value);
                })
                .catch((err) => {
                    clearTimeout(timer);
                    reject(err);
                });
        });
    }

    const isLocked = lockCountdown > 0;

    async function handleSubmit(e: FormEvent) {
        e.preventDefault();
        if (isLocked) return;
        setError('');
        setLoading(true);
        try {
            await withTimeout(login(email, password), 12000);
            // Reset on success
            setFailedAttempts(0);
            sessionStorage.removeItem('pmp.login.fails');
            sessionStorage.removeItem('pmp.login.lockedUntil');
            const currentProfile = useAuthStore.getState().profile;
            if (currentProfile?.tipo === 'posto_fixo') {
                navigate('/posto-fixo/sos');
            } else if (currentProfile?.tipo === 'assistida') {
                navigate('/dashboard');
            } else {
                navigate('/mapa');
            }
        } catch (err: any) {
            const newAttempts = failedAttempts + 1;
            setFailedAttempts(newAttempts);
            sessionStorage.setItem('pmp.login.fails', String(newAttempts));

            if (newAttempts >= MAX_ATTEMPTS) {
                const until = Date.now() + LOCKOUT_MS;
                setLockedUntil(until);
                sessionStorage.setItem('pmp.login.lockedUntil', String(until));
                setError(`Muitas tentativas. Aguarde 30 segundos.`);
            } else if (err?.message === 'timeout') {
                setError('Tempo de login excedido. Verifique a conexão e tente novamente.');
            } else {
                setError(err?.message || 'Credenciais inválidas. Tente novamente.');
            }
        } finally {
            setLoading(false);
        }
    }

    return (
        <div className="login-page">
            <div className="login-card">
                <div className="login-logo">
                    <div className="login-logo-icon">
                        <MapPin size={24} />
                    </div>
                    <span className="login-logo-text">Patrulha Alerta</span>
                </div>
                <p className="login-subtitle">
                    Sistema Institucional de Proteção e Monitoramento
                </p>

                {error && <div className="login-error">{error}</div>}

                <form onSubmit={handleSubmit}>
                    <div className="form-group">
                        <label className="form-label" htmlFor="login-email">
                            E-mail
                        </label>
                        <input
                            id="login-email"
                            type="email"
                            className="form-input"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            placeholder="seu@email.com"
                            required
                            autoComplete="email"
                            autoFocus
                        />
                    </div>

                    <div className="form-group">
                        <label className="form-label" htmlFor="login-password">
                            Senha
                        </label>
                        <div style={{ position: 'relative' }}>
                            <input
                                id="login-password"
                                type={showPassword ? 'text' : 'password'}
                                className="form-input"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                placeholder="••••••••"
                                required
                                autoComplete="current-password"
                                style={{ paddingRight: '2.5rem' }}
                            />
                            <button
                                type="button"
                                onClick={() => setShowPassword(!showPassword)}
                                style={{
                                    position: 'absolute',
                                    right: '0.75rem',
                                    top: '50%',
                                    transform: 'translateY(-50%)',
                                    color: 'var(--text-muted)',
                                    background: 'none',
                                    border: 'none',
                                    padding: '0.25rem',
                                    cursor: 'pointer',
                                }}
                                aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                            >
                                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                            </button>
                        </div>
                    </div>

                    <button
                        type="submit"
                        className="btn btn-primary btn-lg w-full"
                        disabled={loading || isLocked}
                        style={{ marginTop: '0.5rem' }}
                    >
                        {isLocked ? (
                            `Aguarde ${lockCountdown}s`
                        ) : loading ? (
                            <span className="flex items-center gap-2">
                                <span className="spinner" style={{ width: 18, height: 18, borderWidth: 2 }} />
                                Entrando...
                            </span>
                        ) : (
                            'Entrar'
                        )}
                    </button>
                </form>

                <p
                    style={{
                        textAlign: 'center',
                        marginTop: '1.5rem',
                        fontSize: 'var(--font-size-xs)',
                        color: 'var(--text-muted)',
                    }}
                >
                    Sistema de uso institucional restrito.
                    <br />
                    Acesso apenas para usuários autorizados.
                </p>
            </div>
        </div>
    );
}
