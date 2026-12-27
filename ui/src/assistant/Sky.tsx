declare const __AIDE_INLINE_DAWN__: string;
const source = typeof __AIDE_INLINE_DAWN__ === 'string' ? __AIDE_INLINE_DAWN__ : '/aide-dawn.webp';

export function Sky({ className = 'pa-sky' }: { className?: string }) {
  return <img alt="" aria-hidden="true" draggable={false} className={className} width={2172} height={724}
    fetchPriority="high" src={source} />;
}
