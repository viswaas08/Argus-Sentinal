export function ArgusLogo({ className = 'h-8 w-8' }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect width="64" height="64" rx="14" fill="#344B67" />
      <path
        d="M32 10L50 17.5V31.5C50 43.2 42.3 52.8 32 56C21.7 52.8 14 43.2 14 31.5V17.5L32 10Z"
        fill="#182230"
        stroke="#54799F"
        strokeWidth="2.5"
      />
      <path
        d="M21 32C24 26.5 28 24 32 24C36 24 40 26.5 43 32C40 37.5 36 40 32 40C28 40 24 37.5 21 32Z"
        stroke="#FFFFFF"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <circle cx="32" cy="32" r="4.5" fill="#27845A" stroke="#FFFFFF" strokeWidth="1.5" />
    </svg>
  );
}
