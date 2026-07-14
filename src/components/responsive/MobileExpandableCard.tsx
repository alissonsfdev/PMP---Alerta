import { useId, useState } from 'react';
import type React from 'react';
import { ChevronDown, MoreVertical } from 'lucide-react';

export interface ResponsiveInfoItem {
    label: string;
    value: React.ReactNode;
}

export interface ResponsiveAction {
    label: string;
    onClick: () => void;
    primary?: boolean;
    destructive?: boolean;
    icon?: React.ReactNode;
}

interface MobileExpandableCardProps {
    title: React.ReactNode;
    subtitle?: React.ReactNode;
    status?: React.ReactNode;
    priority?: React.ReactNode;
    primaryInfo?: ResponsiveInfoItem[];
    expandedInfo?: ResponsiveInfoItem[];
    actions?: ResponsiveAction[];
    defaultExpanded?: boolean;
    onOpen?: () => void;
}

export default function MobileExpandableCard({
    title,
    subtitle,
    status,
    priority,
    primaryInfo = [],
    expandedInfo = [],
    actions = [],
    defaultExpanded = false,
    onOpen,
}: MobileExpandableCardProps) {
    const contentId = useId();
    const [expanded, setExpanded] = useState(defaultExpanded);
    const [menuOpen, setMenuOpen] = useState(false);
    const primaryAction = actions.find((action) => action.primary) ?? actions[0];
    const secondaryActions = actions.filter((action) => action !== primaryAction);

    const toggle = () => {
        setExpanded((prev) => {
            const next = !prev;
            if (next) onOpen?.();
            return next;
        });
    };

    return (
        <article className="mobile-expandable-card">
            <button
                type="button"
                className="mobile-expandable-card__summary"
                onClick={toggle}
                aria-expanded={expanded}
                aria-controls={contentId}
            >
                <span className="mobile-expandable-card__heading">
                    <span className="mobile-expandable-card__title">{title}</span>
                    {(status || priority) && (
                        <span className="mobile-expandable-card__badges">
                            {status}
                            {priority}
                        </span>
                    )}
                </span>
                {subtitle && <span className="mobile-expandable-card__subtitle">{subtitle}</span>}
                {primaryInfo.length > 0 && (
                    <span className="mobile-expandable-card__primary-info">
                        {primaryInfo.map((item) => (
                            <span key={item.label} className="mobile-expandable-card__info-line">
                                <span>{item.label}</span>
                                <strong>{item.value}</strong>
                            </span>
                        ))}
                    </span>
                )}
                <span className="mobile-expandable-card__toggle">
                    {expanded ? 'Fechar' : 'Ver'}
                    <ChevronDown size={18} aria-hidden className={expanded ? 'is-open' : ''} />
                </span>
            </button>

            <div id={contentId} className="mobile-expandable-card__details" hidden={!expanded}>
                {expandedInfo.length > 0 && (
                    <dl className="mobile-expandable-card__detail-grid">
                        {expandedInfo.map((item) => (
                            <div key={item.label} className="mobile-expandable-card__detail-item">
                                <dt>{item.label}</dt>
                                <dd>{item.value || '-'}</dd>
                            </div>
                        ))}
                    </dl>
                )}

                {actions.length > 0 && (
                    <div className="mobile-expandable-card__actions">
                        {primaryAction && (
                            <button
                                type="button"
                                className={`btn ${primaryAction.destructive ? 'btn-danger' : 'btn-primary'}`}
                                onClick={primaryAction.onClick}
                            >
                                {primaryAction.icon}
                                {primaryAction.label}
                            </button>
                        )}
                        {secondaryActions.length > 0 && (
                            <div className="mobile-expandable-card__menu">
                                <button
                                    type="button"
                                    className="btn btn-secondary btn-icon"
                                    aria-label="Mais ações"
                                    aria-expanded={menuOpen}
                                    onClick={() => setMenuOpen((prev) => !prev)}
                                >
                                    <MoreVertical size={18} />
                                </button>
                                {menuOpen && (
                                    <div className="mobile-expandable-card__menu-list">
                                        {secondaryActions.map((action) => (
                                            <button
                                                key={action.label}
                                                type="button"
                                                className={action.destructive ? 'is-destructive' : ''}
                                                onClick={() => {
                                                    setMenuOpen(false);
                                                    action.onClick();
                                                }}
                                            >
                                                {action.icon}
                                                {action.label}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                )}
            </div>
        </article>
    );
}
