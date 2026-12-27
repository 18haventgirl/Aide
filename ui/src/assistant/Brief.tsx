import type { ReactNode } from 'react';
import { ChevronRight, Sunrise } from 'lucide-react';
import { greeting, monthDay, weekday } from './domain';
import { Sky } from './Sky';

export function Brief({ now, user, caption, children }: { now: string; user: string; caption: string; children: ReactNode }) {
  return <section className="pa-hero">
    <Sky />
    <div className="pa-hello">
      <div className="pa-row"><Sunrise size={17} />{monthDay(now)}&ensp;星期{weekday(now)}</div>
      <h1>{greeting(now)}，{user}</h1>
      <p>{caption}</p>
    </div>
    {children}
  </section>;
}

export function SectionHeading({ title, icon, more, click }: { title: string; icon: ReactNode; more?: string; click?: () => void }) {
  return <div className="pa-between pa-section-head">
    <h2>{icon}{title}</h2>
    {click && <button className="pa-plain" onClick={click}>{more}<ChevronRight size={15} /></button>}
  </div>;
}
