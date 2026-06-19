import { useState, useEffect, useCallback } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
    LayoutDashboard,
    Map,
    Users,
    Shield,
    Bell,
    AlertTriangle,
    Navigation,
    Settings,
    LogOut,
    Menu,
    X,
    Sun,
    Moon,
    MapPin,
    ClipboardCheck,
    Building2,
    User,
    Calendar,
    History,
    Volume2,
    VolumeX,
    FileText,
    FileBarChart
} from 'lucide-react';
import useAuthStore from '../store/authStore';
import CitySelector from './CitySelector';
import { useSosAlarm } from '../hooks/useSosAlarm';

interface LayoutProps {
    children: React.ReactNode;
}

export default function Layout({ children }: LayoutProps) {
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const [mapFullscreen, setMapFullscreen] = useState(false);
    const { profile, logout } = useAuthStore();
    const [darkMode, setDarkMode] = useState(() => {
        const saved = localStorage.getItem('pmp-theme');
        if (saved) return saved === 'dark';
        // Sem preferência salva: assistida = dark, demais = light
        return profile?.tipo === 'assistida';
    });
    const location = useLocation();
    const navigate = useNavigate();

    // Quando o perfil carregar, definir tema padrão se não houver preferência salva
    useEffect(() => {
        const saved = localStorage.getItem('pmp-theme');
        if (!saved && profile) {
            const defaultDark = profile.tipo === 'assistida';
            setDarkMode(defaultDark);
        }
    }, [profile]);

    useEffect(() => {
        const handleMapFullscreen = (e: Event) => setMapFullscreen((e as CustomEvent).detail);
        window.addEventListener('map-fullscreen', handleMapFullscreen);
        return () => window.removeEventListener('map-fullscreen', handleMapFullscreen);
    }, []);

    useEffect(() => {
        document.documentElement.setAttribute('data-theme', darkMode ? 'dark' : 'light');
        localStorage.setItem('pmp-theme', darkMode ? 'dark' : 'light');
    }, [darkMode]);

    useEffect(() => {
        setSidebarOpen(false);
    }, [location.pathname]);

    useEffect(() => {
        const toggleSidebar = () => setSidebarOpen(prev => !prev);
        window.addEventListener('toggle-sidebar', toggleSidebar);
        return () => window.removeEventListener('toggle-sidebar', toggleSidebar);
    }, []);

    const handleLogout = useCallback(async () => {
        await logout();
        navigate('/login');
    }, [logout, navigate]);

    const isAssistida = profile?.tipo === 'assistida';
    const isPostoFixo = profile?.tipo === 'posto_fixo';
    const { muted: sireneMuted, toggleMute: toggleSireneMute } = useSosAlarm();

    const menuSections = [
        {
            title: 'Operação S.O.S',
            items: [
                { to: '/dashboard', label: 'Painel Central', icon: LayoutDashboard, roles: ['master', 'coordenador', 'admin', 'operador'] },
                { to: '/mapa', label: 'Mapa Interativo', icon: Map, roles: ['master', 'coordenador', 'admin', 'operador'] },
                { to: '/sos', label: 'Alertas de Emergência', icon: AlertTriangle, roles: ['master', 'coordenador', 'admin', 'operador'], badge: true },
            ]
        },
        {
            title: 'Patrulhas',
            items: [
                { to: '/planejamento', label: 'Patrulha Inteligente', icon: Calendar, roles: ['master', 'coordenador', 'admin', 'operador'] },
                { to: '/visitas', label: 'Visitas Agendadas', icon: Navigation, roles: ['master', 'coordenador', 'admin', 'operador'] },
                { to: '/historico-visitas', label: 'Histórico de Visitas', icon: History, roles: ['master', 'coordenador', 'admin', 'operador'] },
                { to: '/historico', label: 'Histórico Operacional', icon: History, roles: ['master', 'coordenador', 'admin', 'operador'] },
                { to: '/historico-postos', label: 'Histórico Postos Fixos', icon: Building2, roles: ['master', 'coordenador'] },
            ]
        },
        {
            title: 'Registros',
            items: [
                { to: '/assistidas', label: 'Base de Assistidas', icon: Users, roles: ['master', 'coordenador'] },
                { to: '/postos-fixos', label: 'Postos Fixos', icon: Building2, roles: ['master', 'coordenador'] },
                { to: '/agressores', label: 'Base de Agressores', icon: Shield, roles: ['master', 'coordenador'] },
            ]
        },
        {
            title: 'Administração',
            items: [
                { to: '/equipe', label: 'Gestão da Equipe', icon: Shield, roles: ['master', 'coordenador'] },
                { to: '/notificacoes', label: 'Notificações (Push)', icon: Bell, roles: ['master', 'coordenador'] },
                { to: '/relatorios', label: 'Relatórios', icon: FileBarChart, roles: ['master', 'coordenador'] },
                { to: '/auditoria', label: 'Auditoria', icon: FileText, roles: ['master', 'coordenador'] },
                { to: '/cidades', label: 'Gerir Cidades', icon: Building2, roles: ['master'] },
                { to: '/configuracoes', label: 'Configurações Globais', icon: Settings, roles: ['master', 'coordenador'] },
            ]
        },
        {
            title: 'Conta',
            items: [
                { to: '/meu-perfil', label: 'Meu Perfil', icon: User, roles: ['master', 'coordenador', 'admin', 'operador'] },
            ]
        }
    ];

    const assistidaNavItems = [
        { to: '/dashboard', label: 'Botão Girassol', icon: AlertTriangle, roles: ['assistida'] },
        { to: '/minhas-visitas', label: 'Minhas Visitas', icon: Calendar, roles: ['assistida'] },
        { to: '/minhas-notificacoes', label: 'Minhas Notificações', icon: Bell, roles: ['assistida'] },
        { to: '/perfil', label: 'Meu Perfil', icon: User, roles: ['assistida'] },
    ];

    const postoFixoNavItems = [
        { to: '/posto-fixo/sos', label: 'Emergência SOS', icon: AlertTriangle },
        { to: '/meu-perfil', label: 'Meu Perfil', icon: User },
    ];

    // Pre-filter sections
    const filteredSections = menuSections.map(section => ({
        ...section,
        items: section.items.filter(item => item.roles.includes(profile?.tipo || ''))
    })).filter(section => section.items.length > 0);

    const initials = profile?.nome
        ? profile.nome
            .split(' ')
            .map((n) => n[0])
            .join('')
            .slice(0, 2)
            .toUpperCase()
        : '?';

    return (
        <div className={`app-layout ${mapFullscreen ? 'map-fullscreen' : ''}`}>
            {/* Sidebar Toggle */}
            <button
                className="sidebar-toggle"
                onClick={() => setSidebarOpen(!sidebarOpen)}
                aria-label="Menu"
            >
                {sidebarOpen ? <X size={20} /> : <Menu size={20} />}
            </button>

            {/* Sidebar Overlay */}
            <div
                className={`sidebar-overlay ${sidebarOpen ? 'visible' : ''}`}
                onClick={() => setSidebarOpen(false)}
            />

            {/* Sidebar */}
            <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
                <div className="sidebar-header">
                    <img src="/pwa-512x512.png" alt="Logo" className="sidebar-logo-img" style={{ width: 40, height: 40, borderRadius: 'var(--radius-md)' }} />
                    <div>
                        <div className="sidebar-title">Patrulha Alerta</div>
                        <div className="sidebar-subtitle">Gestão Operacional</div>
                    </div>
                </div>

                <CitySelector />

                <nav className="sidebar-nav">
                    <div className="sidebar-section">
                        {isPostoFixo ? (
                            <>
                                <div className="sidebar-section-title">Meu Acesso</div>
                                {postoFixoNavItems.map((item) => (
                                    <NavLink key={item.to} to={item.to} className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}>
                                        <item.icon className="sidebar-link-icon" size={20} />
                                        <span>{item.label}</span>
                                    </NavLink>
                                ))}
                            </>
                        ) : isAssistida ? (
                            <>
                                <div className="sidebar-section-title">Meu Acesso</div>
                                {assistidaNavItems.map((item) => (
                                    <NavLink key={item.to} to={item.to} className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}>
                                        <item.icon className="sidebar-link-icon" size={20} />
                                        <span>{item.label}</span>
                                    </NavLink>
                                ))}
                            </>
                        ) : (
                            filteredSections.map((section, idx) => (
                                <div key={idx} style={{ marginBottom: '1.5rem' }}>
                                    <div className="sidebar-section-title" style={{ paddingLeft: '0.5rem', color: 'var(--text-muted)', fontSize: '0.75rem', fontWeight: 600, letterSpacing: '0.5px', textTransform: 'uppercase', marginBottom: '0.5rem' }}>
                                        {section.title}
                                    </div>
                                    {section.items.map((item) => (
                                        <NavLink
                                            key={item.to}
                                            to={item.to}
                                            className={({ isActive }) =>
                                                `sidebar-link ${isActive ? 'active' : ''}`
                                            }
                                        >
                                            <item.icon className="sidebar-link-icon" size={20} />
                                            <span>{item.label}</span>
                                        </NavLink>
                                    ))}
                                </div>
                            ))
                        )}
                    </div>
                </nav>

                <div className="sidebar-footer">
                    <div className="sidebar-user">
                        <div className="sidebar-user-avatar">{initials}</div>
                        <div className="sidebar-user-info">
                            <div className="sidebar-user-name">{profile?.nome || 'Usuário'}</div>
                            <div className="sidebar-user-role">
                                {profile?.tipo}{' '}
                                {profile?.cidade_nome ? `• ${profile.cidade_nome}` : ''}
                            </div>
                        </div>
                    </div>
                    <div className="sidebar-footer-actions">
                        {!isAssistida && !isPostoFixo && (
                            <button
                                className={`btn btn-sm ${sireneMuted ? 'btn-ghost' : 'btn-danger'}`}
                                onClick={toggleSireneMute}
                                title={sireneMuted ? 'Ativar sirene SOS' : 'Silenciar sirene SOS'}
                            >
                                {sireneMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
                            </button>
                        )}
                        <button
                            className="btn btn-ghost btn-sm"
                            onClick={() => setDarkMode(!darkMode)}
                            title={darkMode ? 'Modo Claro' : 'Modo Escuro'}
                        >
                            {darkMode ? <Sun size={16} /> : <Moon size={16} />}
                        </button>
                        <button className="btn btn-ghost btn-sm" onClick={handleLogout} title="Sair">
                            <LogOut size={16} />
                            <span>Sair</span>
                        </button>
                    </div>
                </div>
            </aside>

            {/* Main Content */}
            <main className="main-content">{children}</main>
        </div>
    );
}
