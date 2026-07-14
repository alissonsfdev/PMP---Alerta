import type React from 'react';

interface ResponsiveDataTableProps {
    children: React.ReactNode;
    mobileCards: React.ReactNode;
    className?: string;
}

export default function ResponsiveDataTable({ children, mobileCards, className = '' }: ResponsiveDataTableProps) {
    return (
        <div className={`responsive-data-table ${className}`}>
            <div className="responsive-data-table__desktop">{children}</div>
            <div className="responsive-data-table__mobile">{mobileCards}</div>
        </div>
    );
}
