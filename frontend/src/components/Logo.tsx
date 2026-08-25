interface LogoProps {
  size?: number;
  withWordmark?: boolean;
}

/**
 * Brand mark: a health indicator dial with a check, referencing both an SEO
 * score and a readiness check.
 */
export default function Logo({ size = 36, withWordmark = true }: LogoProps) {
  return (
    <span className="inline-flex items-center gap-3">
      <span
        className="inline-flex items-center justify-center rounded-[10px]"
        style={{
          width: size,
          height: size,
          background: 'linear-gradient(135deg, #15803D, #16A34A)',
        }}
      >
        <svg
          width={size * 0.62}
          height={size * 0.62}
          viewBox="0 0 24 24"
          fill="none"
          stroke="#ffffff"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M21 12a9 9 0 1 1-4.2-7.6" />
          <path d="M9 12l2.5 2.5L21 5" />
        </svg>
      </span>
      {withWordmark && (
        <span className="hidden text-lg font-bold tracking-[-0.3px] text-ink sm:inline">
          SEO Readiness <span className="text-primary">Checker</span>
        </span>
      )}
    </span>
  );
}
