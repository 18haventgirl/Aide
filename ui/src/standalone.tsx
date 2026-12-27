import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import Tour from './assistant/Tour';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import ErrorBoundary from './components/ErrorBoundary';
import { Studio, type StudioView } from './studio/Studio';
import { Navigation, type Page } from './studio/Navigation';

export function Standalone() {
  const [page, select] = useState<StudioView>('overview');
  const [total, count] = useState(0);
  const [reset, restart] = useState(0);

  function navigate(view: Page) {
    if (view === 'overview' || view === 'compare' || view === 'brief') select(view);
  }

  return <div className="app-shell a-shell">
    <Navigation width={222} demo standalone agents={false} page={page} select={navigate}
      total={total} reset={() => restart(value => value + 1)} />
    <main className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <Studio view={page} navigate={navigate} count={count} reset={reset} />
    </main>
  </div>;
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary><MemoryRouter><Routes>
    <Route path="/demo" element={<Standalone />} />
    <Route path="*" element={<Tour signedIn={false} offline />} />
  </Routes></MemoryRouter></ErrorBoundary>,
);
