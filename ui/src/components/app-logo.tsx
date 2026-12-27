declare const __AIDE_INLINE_LOGO__: string;
const logo = typeof __AIDE_INLINE_LOGO__ === 'string' ? __AIDE_INLINE_LOGO__ : '/ai-assistant.svg';

export function AppLogo({ compact = false }: { compact?: boolean }) {
  return <div className="a-logo">
    <img src={logo} width="37" height="37" alt={compact ? 'Aide' : ''} />
    {!compact && <span>Aide</span>}
  </div>;
}
