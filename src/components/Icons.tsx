interface IconProps {
  className?: string;
  size?: number;
}

export function AppLogo({ className, size = 28 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className ? `brand-logo ${className}` : "brand-logo"}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="acw-tile-bg" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#d8f0df" />
          <stop offset="100%" stopColor="#9fcfa9" />
        </linearGradient>
        <linearGradient id="acw-check-bg" x1="8" y1="16" x2="56" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f5fbf6" />
          <stop offset="100%" stopColor="#d9eee0" />
        </linearGradient>
      </defs>
      {/* Outer rounded icon tile */}
      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="14"
        fill="url(#acw-tile-bg)"
        stroke="#2e6b46"
        strokeWidth="1.5"
      />
      {/* Subtle check drop shadow */}
      <rect x="7" y="18.5" width="50" height="30" rx="4" fill="#1e4c30" fillOpacity="0.16" />
      {/* Check card */}
      <rect
        x="7"
        y="17"
        width="50"
        height="30"
        rx="4"
        fill="url(#acw-check-bg)"
        stroke="#3e7e57"
        strokeWidth="1.5"
      />
      {/* Top-left payer header bars */}
      <rect x="12" y="22" width="16" height="2.4" rx="1.2" fill="#2c6744" />
      <rect x="12" y="26.2" width="11" height="1.8" rx="0.9" fill="#5e9975" />
      {/* Top-right check number & date */}
      <rect x="42" y="22" width="10" height="2.4" rx="1.2" fill="#2c6744" />
      <rect x="39" y="26.2" width="13" height="1.8" rx="0.9" fill="#77ae8b" />
      {/* Pay-to line */}
      <line x1="12" y1="33.2" x2="36" y2="33.2" stroke="#4d8b66" strokeWidth="1.5" strokeLinecap="round" />
      {/* Amount box */}
      <rect
        x="39"
        y="29.6"
        width="13"
        height="7.4"
        rx="1.6"
        fill="#ffffff"
        stroke="#3e7e57"
        strokeWidth="1.2"
      />
      <text
        x="45.5"
        y="35.3"
        textAnchor="middle"
        fontSize="5.8"
        fontWeight="700"
        fontFamily="-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
        fill="#1e5736"
      >
        $
      </text>
      {/* Signature wave on bottom-right */}
      <path
        d="M35.5 40.8C37.5 38.4 39.2 42 41.2 40.2C43 38.6 44.5 41.6 46.8 39.8C48.4 38.6 49.8 40.6 51.5 40.4"
        stroke="#215c3a"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* MICR dashes on bottom-left */}
      <rect x="12" y="40.5" width="4.5" height="2" rx="0.6" fill="#2e6b46" />
      <rect x="18" y="40.5" width="7" height="2" rx="0.6" fill="#2e6b46" />
      <rect x="26.5" y="40.5" width="5.5" height="2" rx="0.6" fill="#2e6b46" />
    </svg>
  );
}

export function IconDashboard({ className }: IconProps) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </svg>
  );
}

export function IconWriteCheck({ className }: IconProps) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

export function IconRegister({ className }: IconProps) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M7 9h10M7 13h10M7 17h6" />
    </svg>
  );
}

export function IconPayees({ className }: IconProps) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
      <circle cx="12.5" cy="9" r="2.2" />
      <path d="M9 14c.8-1.3 2.1-2 3.5-2s2.7.7 3.5 2" />
    </svg>
  );
}

export function IconEmployees({ className }: IconProps) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="3.5" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a3.5 3.5 0 0 1 0 6.74" />
    </svg>
  );
}

export function IconPayroll({ className }: IconProps) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="M6 12h.01M18 12h.01" />
    </svg>
  );
}

export function IconReports({ className }: IconProps) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M3 3v18h18" />
      <path d="M8 17v-5" />
      <path d="M13 17V8" />
      <path d="M18 17v-8" />
    </svg>
  );
}

export function IconSettings({ className }: IconProps) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.77 1.02 1.41 1.09H21a2 2 0 0 1 0 4h-.09c-.64.07-1.15.49-1.51 1.09z" />
    </svg>
  );
}
