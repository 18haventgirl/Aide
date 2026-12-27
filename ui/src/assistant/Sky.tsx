import { useId } from 'react';

/** Decorative vector landscape, clipped by the daily brief. */
export function Sky() {
  const id = useId().replaceAll(':', '');
  const gradient = (name: string) => 'url(#' + id + name + ')';
  return <svg viewBox="0 0 760 300" preserveAspectRatio="xMaxYMid slice" aria-hidden="true" className="pa-sky" fill="none">
    <defs>
      <linearGradient id={id + 'wash'} x1="0" y1=".5" x2="1" y2=".5">
        <stop stopColor="#eef5ff" stopOpacity="0" /><stop offset=".7" stopColor="#cddeff" /><stop offset="1" stopColor="#bfd6ff" />
      </linearGradient>
      <radialGradient id={id + 'light'}><stop stopColor="#fff7db" /><stop offset="1" stopColor="#fff1df" stopOpacity="0" /></radialGradient>
      <linearGradient id={id + 'cloud'} x2="0" y2="1"><stop stopColor="white" /><stop offset="1" stopColor="white" stopOpacity=".08" /></linearGradient>
      <linearGradient id={id + 'mount'} x2="1" y2=".5"><stop stopColor="#dbe9ff" /><stop offset="1" stopColor="#92b6fb" /></linearGradient>
      <linearGradient id={id + 'ridge'} x2="1" y2="1"><stop stopColor="#ccdcff" /><stop offset="1" stopColor="#618deb" /></linearGradient>
      <linearGradient id={id + 'tip'} x2="0" y2="1"><stop stopColor="white" /><stop offset="1" stopColor="#eef3ff" /></linearGradient>
    </defs>
    <path fill={gradient('wash')} d="M0 0h760v300H0z" />
    <circle cx="559" cy="114" r="164" fill={gradient('light')} />
    <circle cx="559" cy="114" r="48" fill="#fff7dd" />
    <path d="M263 76q6-13 26-13c6-18 41-18 48-6q17-2 25 10 24-1 30 9Z M570 120q21-11 39-9 7-16 33-14 16-24 43-11 16 5 21 21 19-3 28 13Z M452 43c7-9 14-10 22-9 8-12 31-13 37 0 8-1 18 2 21 9Z" fill={gradient('cloud')} opacity=".96" />
    <path d="m158 204 88-36 46-5 63-21 35 9 44-17 22 4 35-17 21 4 18-6 66 24 45-9 39-19 35-9 23-16 22-12v222H158Z" fill={gradient('mount')} opacity=".75" />
    <path d="M40 295 351 173l62-7 37-12 37 8 29-6 34 7 68-30 23-5 38-12 48-21 33-2v207H351Z" fill={gradient('mount')} />
    <path d="M30 299 327 184l61-2 49 6 85-22 36-2 37-7 45-11 53-19 12-1 55-13v187H327Z" fill={gradient('ridge')} />
    <path d="M180 244c105-19 139-54 225-52s123 22 191-8 87-9 164-46v162H180Z" fill={gradient('mount')} />
    <path d="M20 298 257 258c108-19 166-49 259-41 115 8 141-30 244-50v133H257Z" fill={gradient('ridge')} />
    <path d="M0 300 352 288c98-17 184-17 272-38l31-9 87-12 18-6v77H352Z" fill="#638fe5" opacity=".45" />
    <path d="M184 153c55-3 132-10 175-49 44-40-15-57-23-19-11 55 105 60 252-15" stroke="#5785ed" strokeWidth="1.8" strokeDasharray="5 7" strokeLinecap="round" />
    <g transform="translate(571 60) rotate(-12)">
      <path d="m0 1 91-15-69 38Z" fill="#fff" />
      <path d="m22 24 69-38-64 61Z" fill="#6995f6" />
      <path d="m27 47 64-61-57 45Z" fill="#315ed4" />
      <path d="M30 24 91-14 63 42Z" fill={gradient('tip')} />
      <path d="M30 24 91-14 57 29Z" fill="white" />
    </g>
    <path d="m432 79 3-5 2 5 5 2-5 2-2 5-3-5-5-2ZM692 39l2-4 2 4 4 2-4 2-2 4-2-4-4-2ZM501 95l2-4 2 4 4 2-4 1-2 5-2-5-4-1Z" fill="white" />
  </svg>;
}
