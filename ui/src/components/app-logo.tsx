export function AppLogo({ compact = false }: { compact?: boolean }) {
  return <div className="a-logo">
    <img src="/ai-assistant.svg" width="37" height="37" alt={compact ? 'Aide' : ''} />
    {!compact && <span>Aide</span>}
  </div>;
}
